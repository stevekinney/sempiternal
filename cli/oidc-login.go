package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

func runAuth(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	const usage = "Usage: temporal auth <login|status|logout> [options]"
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" {
		fmt.Fprintln(stdout, usage)
		return 0
	}
	command := args[0]
	if command != "login" && command != "status" && command != "logout" {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	flags := flag.NewFlagSet("auth "+command, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	path := flags.String("session-file", "", "Path to the private local session file")
	settings := configuration{}
	var issuer, clientID, scopes string
	var callbackPort int
	if command == "login" {
		flags.StringVar(&issuer, "issuer", "", "OpenID Connect issuer URL")
		flags.StringVar(&clientID, "client-id", "", "OIDC public client ID")
		flags.StringVar(&scopes, "scopes", "openid offline_access", "Space-separated OIDC and API scopes")
		flags.StringVar(&settings.address, "address", "127.0.0.1:7233", "Temporal service host:port")
		flags.BoolVar(&settings.tls, "tls", false, "Use TLS for the Temporal connection")
		flags.IntVar(&callbackPort, "callback-port", 0, "Loopback redirect port (0 picks an available port)")
	}
	if err := flags.Parse(args[1:]); errors.Is(err, flag.ErrHelp) {
		fmt.Fprintf(stdout, "Usage: temporal auth %s [options]\n", command)
		flags.SetOutput(stdout)
		flags.PrintDefaults()
		return 0
	} else if err != nil || flags.NArg() != 0 || *path == "" {
		fmt.Fprintln(stderr, "Invalid auth options. Pass --session-file and use --help for the available options.")
		return 2
	}
	var err error
	switch command {
	case "login":
		if issuer == "" || clientID == "" || callbackPort < 0 || callbackPort > 65535 || !settings.canSendBearer() {
			fmt.Fprintln(stderr, "Login requires an issuer, client ID, valid callback port, and a TLS or literal loopback Temporal address.")
			return 2
		}
		ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		defer cancel()
		err = loginOIDC(ctx, *path, settings, issuer, clientID, strings.Fields(scopes), callbackPort, stdout)
	case "status":
		err = describeOIDCSession(stdout, *path)
	case "logout":
		ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		err = removeOIDCSession(ctx, *path)
	}
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	return 0
}

func loginOIDC(ctx context.Context, path string, settings configuration, issuer, clientID string, scopes []string, callbackPort int, stdout io.Writer) error {
	ctx, provider, oauth, err := discoverOIDC(ctx, issuer, clientID)
	if err != nil {
		return err
	}
	oauth.Scopes = []string{oidcOpenIDScope}
	for _, scope := range scopes {
		if scope != oidcOpenIDScope {
			oauth.Scopes = append(oauth.Scopes, scope)
		}
	}
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", callbackPort))
	if err != nil {
		return errors.New("could not open the OIDC loopback callback listener")
	}
	defer listener.Close()
	const callbackPath = "/oidc/callback"
	oauth.RedirectURL = "http://" + listener.Addr().String() + callbackPath
	state, nonce, verifier := oauth2.GenerateVerifier(), oauth2.GenerateVerifier(), oauth2.GenerateVerifier()
	type callback struct {
		code   string
		denied bool
	}
	received := make(chan callback, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+callbackPath, func(writer http.ResponseWriter, request *http.Request) {
		query := request.URL.Query()
		if subtle.ConstantTimeCompare([]byte(query.Get("state")), []byte(state)) != 1 {
			http.Error(writer, "Unexpected login state.", http.StatusBadRequest)
			return
		}
		code, denied := query.Get("code"), query.Has("error")
		if code == "" && !denied {
			http.Error(writer, "Missing login response.", http.StatusBadRequest)
			return
		}
		select {
		case received <- callback{code: code, denied: denied}:
			writer.Header().Set("Cache-Control", "no-store")
			fmt.Fprintln(writer, "Login response received. You can return to the terminal.")
		default:
			http.Error(writer, "Login response already received.", http.StatusConflict)
		}
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	defer server.Close()
	stopped := make(chan error, 1)
	go func() { stopped <- server.Serve(listener) }()

	authorizationOptions := []oauth2.AuthCodeOption{
		oauth2.S256ChallengeOption(verifier), oauth2.SetAuthURLParam("nonce", nonce),
	}
	if slices.Contains(oauth.Scopes, "offline_access") {
		authorizationOptions = append(authorizationOptions, oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("prompt", "consent"))
	}
	authorization := oauth.AuthCodeURL(state, authorizationOptions...)
	if _, err := fmt.Fprintf(stdout, "Open this URL in your browser:\n%s\n", authorization); err != nil {
		return errors.New("could not display the OIDC login URL")
	}
	var response callback
	select {
	case response = <-received:
	case <-ctx.Done():
		return errors.New("OIDC browser login was canceled or timed out")
	case <-stopped:
		return errors.New("OIDC loopback callback listener stopped")
	}
	shutdown, cancel := context.WithTimeout(context.Background(), time.Second)
	_ = server.Shutdown(shutdown)
	cancel()
	if response.denied {
		return errors.New("OIDC browser login was denied")
	}

	token, err := oauth.Exchange(ctx, response.code, oauth2.VerifierOption(verifier))
	if err != nil || !validOIDCAccessToken(token) {
		return errors.New("OIDC authorization code exchange failed or returned an unusable access token")
	}
	identity, err := verifyOIDCIdentity(ctx, provider, clientID, token)
	if err != nil || subtle.ConstantTimeCompare([]byte(identity.Nonce), []byte(nonce)) != 1 {
		return errors.New("OIDC identity or nonce verification failed")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return errOIDCSession
	}
	lock, err := lockOIDCSession(ctx, path)
	if err != nil {
		return err
	}
	defer lock.Close()
	session := oidcSession{
		Issuer: issuer, ClientID: clientID, Subject: identity.Subject,
		Address: settings.address, TLS: settings.tls, Token: *token,
	}
	if err := writeOIDCSession(path, session); err != nil {
		return err
	}
	return describeOIDCSession(stdout, path)
}

const oidcOpenIDScope = "openid"

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/gofrs/flock"
	"golang.org/x/oauth2"
)

var errOIDCSession = errors.New("could not use the configured OIDC session; run temporal auth login")

type oidcSession struct {
	Issuer   string       `json:"issuer"`
	ClientID string       `json:"clientId"`
	Subject  string       `json:"subject"`
	Address  string       `json:"address"`
	TLS      bool         `json:"tls"`
	Token    oauth2.Token `json:"token"`
}

func secureOIDCURL(raw string, localIssuer bool) bool {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.Fragment != "" {
		return false
	}
	return parsed.Scheme == "https" ||
		(localIssuer && parsed.Scheme == "http" && net.ParseIP(parsed.Hostname()).IsLoopback())
}

func discoverOIDC(ctx context.Context, issuer, clientID string) (context.Context, *oidc.Provider, *oauth2.Config, error) {
	if !secureOIDCURL(issuer, true) {
		return ctx, nil, nil, errors.New("OIDC issuer must use HTTPS or a literal loopback address")
	}
	allowLoopback := strings.HasPrefix(issuer, "http://")
	ctx = oidc.ClientContext(ctx, &http.Client{
		Timeout: 15 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	})
	provider, err := oidc.NewProvider(ctx, issuer)
	if err != nil {
		return ctx, nil, nil, errors.New("OIDC discovery failed")
	}
	var discovery struct {
		JWKS string `json:"jwks_uri"`
	}
	endpoint := provider.Endpoint()
	if provider.Claims(&discovery) != nil || !secureOIDCURL(discovery.JWKS, allowLoopback) ||
		!secureOIDCURL(endpoint.AuthURL, allowLoopback) || !secureOIDCURL(endpoint.TokenURL, allowLoopback) {
		return ctx, nil, nil, errors.New("OIDC discovery returned invalid endpoints")
	}
	endpoint.AuthStyle = oauth2.AuthStyleInParams
	return ctx, provider, &oauth2.Config{ClientID: clientID, Endpoint: endpoint}, nil
}

func readOIDCSession(path string) (oidcSession, error) {
	var session oidcSession
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || (runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0) {
		return session, errOIDCSession
	}
	file, err := os.Open(path)
	if err != nil {
		return session, errOIDCSession
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, 256*1024+1))
	if err != nil || len(content) > 256*1024 || json.Unmarshal(content, &session) != nil ||
		session.Issuer == "" || session.ClientID == "" || session.Subject == "" {
		return oidcSession{}, errOIDCSession
	}
	return session, nil
}

func writeOIDCSession(path string, session oidcSession) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".temporal-session-")
	if err != nil {
		return errOIDCSession
	}
	defer os.Remove(file.Name())
	writeErr := json.NewEncoder(file).Encode(session)
	syncErr := file.Sync()
	closeErr := file.Close()
	if writeErr != nil || syncErr != nil || closeErr != nil || os.Rename(file.Name(), path) != nil {
		return errOIDCSession
	}
	return nil
}

func lockOIDCSession(ctx context.Context, path string) (*flock.Flock, error) {
	lock := flock.New(path+".lock", flock.SetPermissions(0o600))
	ok, err := lock.TryLockContext(ctx, 50*time.Millisecond)
	if err != nil || !ok {
		_ = lock.Close()
		return nil, errOIDCSession
	}
	return lock, nil
}

func validOIDCAccessToken(token *oauth2.Token) bool {
	return token != nil && !token.Expiry.IsZero() && token.Valid() &&
		(token.TokenType == "" || strings.EqualFold(token.TokenType, "Bearer")) &&
		bearerTokenPattern.MatchString(token.AccessToken)
}

func verifyOIDCIdentity(ctx context.Context, provider *oidc.Provider, clientID string, token *oauth2.Token) (*oidc.IDToken, error) {
	raw, ok := token.Extra("id_token").(string)
	if !ok || raw == "" {
		return nil, errors.New("the OIDC response did not supply an ID token")
	}
	verified, err := provider.Verifier(&oidc.Config{ClientID: clientID}).Verify(ctx, raw)
	if err != nil || verified.Subject == "" ||
		(verified.AccessTokenHash != "" && verified.VerifyAccessToken(token.AccessToken) != nil) {
		return nil, errors.New("OIDC identity verification failed")
	}
	return verified, nil
}

func (settings configuration) oidcAccessToken(ctx context.Context) (string, error) {
	path := settings.oidcSessionFile
	session, err := readOIDCSession(path)
	if err != nil {
		return "", err
	}
	matches := func(value oidcSession) bool {
		return value.Address == settings.address && value.TLS == settings.tls
	}
	if !matches(session) {
		return "", errors.New("the OIDC session belongs to a different Temporal address or TLS mode")
	}
	if validOIDCAccessToken(&session.Token) {
		return session.Token.AccessToken, nil
	}
	lock, err := lockOIDCSession(ctx, path)
	if err != nil {
		return "", err
	}
	defer lock.Close()
	session, err = readOIDCSession(path)
	if err != nil || !matches(session) {
		return "", errOIDCSession
	}
	if validOIDCAccessToken(&session.Token) {
		return session.Token.AccessToken, nil
	}
	if session.Token.RefreshToken == "" {
		return "", errOIDCSession
	}
	ctx, provider, oauth, err := discoverOIDC(ctx, session.Issuer, session.ClientID)
	if err != nil {
		return "", err
	}
	// Force the refresh grant. A token with an invalid shape or missing
	// expiry cannot be handed back by oauth2's in-memory cache.
	current := oauth2.Token{RefreshToken: session.Token.RefreshToken}
	renewed, err := oauth.TokenSource(ctx, &current).Token()
	if err != nil || !validOIDCAccessToken(renewed) {
		return "", errOIDCSession
	}
	if renewed.Extra("id_token") != nil {
		identity, err := verifyOIDCIdentity(ctx, provider, session.ClientID, renewed)
		if err != nil || identity.Subject != session.Subject {
			return "", errOIDCSession
		}
	}
	session.Token = *renewed
	if err := writeOIDCSession(path, session); err != nil {
		return "", err
	}
	return renewed.AccessToken, nil
}

func describeOIDCSession(out io.Writer, path string) error {
	session, err := readOIDCSession(path)
	if err != nil {
		return err
	}
	return json.NewEncoder(out).Encode(struct {
		Issuer    string    `json:"issuer"`
		Subject   string    `json:"subject"`
		Address   string    `json:"address"`
		ExpiresAt time.Time `json:"expiresAt"`
	}{session.Issuer, session.Subject, session.Address, session.Token.Expiry})
}

func removeOIDCSession(ctx context.Context, path string) error {
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	lock, err := lockOIDCSession(ctx, path)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("could not remove the OIDC session")
	}
	return nil
}

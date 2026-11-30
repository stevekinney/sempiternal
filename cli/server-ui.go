package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	uiserver "github.com/temporalio/ui-server/v2/server"
	uiconfig "github.com/temporalio/ui-server/v2/server/config"
	uioptions "github.com/temporalio/ui-server/v2/server/server_options"
	"gopkg.in/yaml.v3"
)

type localWebUI struct {
	url  string
	stop func()
}

func startLocalUI(ctx context.Context, temporalAddress string, port int, oidcConfig, codecEndpoint string, tls uiconfig.TLS) (localWebUI, error) {
	auth, err := webUIAuthentication(oidcConfig, port)
	if err != nil {
		return localWebUI{}, err
	}
	address := net.JoinHostPort(localServerHost, strconv.Itoa(port))
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return localWebUI{}, fmt.Errorf("reserve Web UI port: %w", err)
	}
	_ = listener.Close() // The UI package opens its own HTTP listener.
	ui := uiserver.NewServer(uioptions.WithConfigProvider(&uiconfig.Config{
		Host:                localServerHost,
		Port:                port,
		TemporalGRPCAddress: temporalAddress,
		TLS:                 tls,
		EnableUI:            true,
		Auth:                auth,
		Codec:               uiconfig.Codec{Endpoint: codecEndpoint},
		CORS:                uiconfig.CORS{CookieInsecure: true},
		HideLogs:            true,
		DisableNewsFetch:    true,
	}))
	exited := make(chan error, 1)
	go func() { exited <- ui.Start() }()
	stop := func() {
		ui.Stop()
		<-exited
	}
	baseURL := "http://" + address
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	client := &http.Client{Timeout: time.Second}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/healthz", nil)
		if err != nil {
			stop()
			return localWebUI{}, err
		}
		response, err := client.Do(request)
		if err == nil {
			_ = response.Body.Close()
			if response.StatusCode == http.StatusOK {
				return localWebUI{url: baseURL, stop: stop}, nil
			}
		}
		select {
		case err := <-exited:
			return localWebUI{}, fmt.Errorf("Web UI exited before readiness: %v", err)
		case <-ctx.Done():
			stop()
			return localWebUI{}, fmt.Errorf("wait for Web UI at %s: %w", baseURL, ctx.Err())
		case <-ticker.C:
		}
	}
}

type standaloneUIOptions struct {
	Address       string
	Port          int
	OIDCConfig    string
	CodecEndpoint string
	TLS           uiconfig.TLS
}

func serveStandaloneUI(ctx context.Context, options standaloneUIOptions, stdout io.Writer) error {
	if options.Port < 1 || options.Port > 65535 {
		return fmt.Errorf("a standalone Web UI requires a valid nonzero port")
	}
	if _, _, err := net.SplitHostPort(options.Address); err != nil {
		return fmt.Errorf("the Temporal frontend address must be host:port")
	}
	if options.CodecEndpoint != "" && !secureHTTPURL(options.CodecEndpoint, true) {
		return fmt.Errorf("the Web UI Codec Server must use HTTPS or a literal loopback address")
	}
	ui, err := startLocalUI(ctx, options.Address, options.Port, options.OIDCConfig, options.CodecEndpoint, options.TLS)
	if err != nil {
		if ctx.Err() != nil {
			return nil
		}
		return err
	}
	defer ui.stop()
	if err := json.NewEncoder(stdout).Encode(struct {
		UIURL string `json:"uiUrl"`
	}{ui.url}); err != nil {
		return err
	}
	<-ctx.Done()
	return nil
}

func webUIAuthentication(path string, port int) (uiconfig.Auth, error) {
	if path == "" {
		return uiconfig.Auth{}, nil
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return uiconfig.Auth{}, fmt.Errorf("could not read the Web UI OIDC configuration file")
	}
	file, err := os.Open(path)
	if err != nil {
		return uiconfig.Auth{}, fmt.Errorf("could not read the Web UI OIDC configuration file")
	}
	defer file.Close()
	var provider uiconfig.AuthProvider
	const maximumConfigBytes = 64 * 1024
	config, err := io.ReadAll(io.LimitReader(file, maximumConfigBytes+1))
	if err != nil || len(config) > maximumConfigBytes || yaml.Unmarshal(config, &provider) != nil {
		return uiconfig.Auth{}, fmt.Errorf("invalid Web UI OIDC configuration file")
	}
	if !secureHTTPURL(provider.ProviderURL, true) || provider.ClientID == "" {
		return uiconfig.Auth{}, fmt.Errorf("Web UI OIDC requires a provider URL and client ID")
	}
	if provider.IssuerUrl != "" && !secureHTTPURL(provider.IssuerUrl, strings.HasPrefix(provider.ProviderURL, "http://")) {
		return uiconfig.Auth{}, fmt.Errorf("invalid Web UI OIDC issuer URL")
	}
	callback := (&url.URL{
		Scheme: "http", Host: net.JoinHostPort(localServerHost, strconv.Itoa(port)), Path: "/auth/sso/callback",
	}).String()
	if provider.CallbackURL != "" && provider.CallbackURL != callback {
		return uiconfig.Auth{}, fmt.Errorf("Web UI OIDC callback must be %s", callback)
	}
	provider.CallbackURL = callback
	provider.Type = "oidc"
	if !slices.Contains(provider.Scopes, "openid") {
		provider.Scopes = append([]string{"openid"}, provider.Scopes...)
	}
	return uiconfig.Auth{Enabled: true, Providers: []uiconfig.AuthProvider{provider}}, nil
}

func secureHTTPURL(raw string, localIssuer bool) bool {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.Fragment != "" {
		return false
	}
	return parsed.Scheme == "https" ||
		(localIssuer && parsed.Scheme == "http" && net.ParseIP(parsed.Hostname()).IsLoopback())
}

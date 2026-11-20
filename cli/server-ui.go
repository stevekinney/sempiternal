package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"time"

	uiserver "github.com/temporalio/ui-server/v2/server"
	uiconfig "github.com/temporalio/ui-server/v2/server/config"
	uioptions "github.com/temporalio/ui-server/v2/server/server_options"
)

type localWebUI struct {
	url  string
	stop func()
}

func startLocalUI(ctx context.Context, temporalAddress string, port int) (localWebUI, error) {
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
		EnableUI:            true,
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

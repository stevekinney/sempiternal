package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLocalInternodeRequiresProcessIdentity(t *testing.T) {
	internode, err := localInternodeTLS()
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	}))
	server.TLS = internode.InternodeServerConfig
	server.StartTLS()
	defer server.Close()

	trustedConfig := internode.InternodeClientConfig
	trustedTransport := &http.Transport{TLSClientConfig: trustedConfig}
	defer trustedTransport.CloseIdleConnections()
	response, err := (&http.Client{Transport: trustedTransport}).Get(server.URL)
	if err != nil {
		t.Fatalf("process identity could not connect: %v", err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("unexpected status from internal listener: %d", response.StatusCode)
	}

	anonymousConfig := trustedConfig.Clone()
	anonymousConfig.Certificates = nil
	anonymousTransport := &http.Transport{TLSClientConfig: anonymousConfig}
	defer anonymousTransport.CloseIdleConnections()
	response, err = (&http.Client{Transport: anonymousTransport}).Get(server.URL)
	if err == nil {
		response.Body.Close()
		t.Fatal("internal listener accepted an anonymous client")
	}
}

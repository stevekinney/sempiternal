package main

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"regexp"
	"strings"
)

const maximumBearerTokenBytes = 64 * 1024

var (
	bearerTokenPattern = regexp.MustCompile(`^[A-Za-z0-9_~+./-]+=*$`)
	errBearerTransport = errors.New("bearer credentials require TLS or a literal loopback address")
	errBearerFile      = errors.New("could not read a bearer token from the configured file")
)

func (settings configuration) canSendBearer() bool {
	host, _, err := net.SplitHostPort(settings.address)
	return err == nil && (settings.tls || net.ParseIP(host).IsLoopback())
}

func (settings configuration) bearerToken(ctx context.Context) (string, error) {
	if settings.bearerTokenFile == "" && settings.oidcSessionFile == "" {
		return "", nil
	}
	if !settings.canSendBearer() {
		return "", errBearerTransport
	}
	if settings.oidcSessionFile != "" {
		return settings.oidcAccessToken(ctx)
	}
	// Check before opening to avoid waiting on a pipe or a device.
	info, err := os.Stat(settings.bearerTokenFile)
	if err != nil || !info.Mode().IsRegular() {
		return "", errBearerFile
	}
	file, err := os.Open(settings.bearerTokenFile)
	if err != nil {
		return "", errBearerFile
	}
	defer file.Close()
	value, err := io.ReadAll(io.LimitReader(file, maximumBearerTokenBytes+1))
	if err != nil || len(value) > maximumBearerTokenBytes {
		return "", errBearerFile
	}
	token := strings.TrimSpace(string(value))
	if !bearerTokenPattern.MatchString(token) {
		return "", errBearerFile
	}
	return token, nil
}

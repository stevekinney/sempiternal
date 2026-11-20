package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"go.temporal.io/server/common/authorization"
	"go.temporal.io/server/common/config"
	"go.temporal.io/server/common/log"
	"go.temporal.io/server/common/rpc/encryption"
	"go.temporal.io/server/temporal"
)

func localAuthentication(path string, logger log.Logger) ([]temporal.ServerOption, *tls.Config, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, nil, err
	}
	file, err := os.Stat(path)
	if err != nil {
		return nil, nil, fmt.Errorf("read public JWKS file: %w", err)
	}
	if !file.Mode().IsRegular() {
		return nil, nil, fmt.Errorf("public JWKS path must be a regular file")
	}
	settings := config.Authorization{
		Authorizer:  "default",
		ClaimMapper: "default",
		JWTKeyProvider: config.JWTKeyProvider{
			KeySourceURIs: []string{localFileURI(path)},
		},
	}
	authorizer, err := authorization.GetAuthorizerFromConfig(&settings)
	if err != nil {
		return nil, nil, err
	}
	mapper, err := authorization.GetClaimMapperFromConfig(&settings, logger)
	if err != nil {
		return nil, nil, err
	}
	internode, err := localInternodeTLS()
	if err != nil {
		return nil, nil, fmt.Errorf("create internal frontend identity: %w", err)
	}
	return []temporal.ServerOption{
		temporal.WithAuthorizer(authorizer),
		temporal.WithClaimMapper(func(*config.Config) authorization.ClaimMapper { return mapper }),
		temporal.WithTLSConfigFactory(internode),
	}, internode.InternodeClientConfig, nil
}

// Trust only this process's ephemeral identity on the internal RPC listeners.
func localInternodeTLS() (*encryption.FixedTLSConfigProvider, error) {
	privateKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	template := &x509.Certificate{
		NotBefore:   now.Add(-time.Minute),
		NotAfter:    now.AddDate(1, 0, 0),
		IPAddresses: []net.IP{net.ParseIP(localServerHost)},
		KeyUsage:    x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth, x509.ExtKeyUsageClientAuth},
	}
	encoded, err := x509.CreateCertificate(rand.Reader, template, template, &privateKey.PublicKey, privateKey)
	if err != nil {
		return nil, err
	}
	certificate, err := x509.ParseCertificate(encoded)
	if err != nil {
		return nil, err
	}
	trusted := x509.NewCertPool()
	trusted.AddCert(certificate)
	identity := tls.Certificate{Certificate: [][]byte{encoded}, PrivateKey: privateKey, Leaf: certificate}
	return &encryption.FixedTLSConfigProvider{
		InternodeServerConfig: &tls.Config{
			MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{identity},
			ClientAuth: tls.RequireAndVerifyClientCert, ClientCAs: trusted,
		},
		InternodeClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{identity},
			RootCAs: trusted, ServerName: localServerHost,
		},
	}, nil
}

func configureLocalArchive(configuration *config.Config, directory string) error {
	directory, err := filepath.Abs(directory)
	if err != nil {
		return err
	}
	store := &config.FilestoreArchiver{FileMode: "0600", DirMode: "0700"}
	configuration.Archival.History = config.HistoryArchival{
		State: config.ArchivalEnabled, EnableRead: true,
		Provider: &config.HistoryArchiverProvider{Filestore: store},
	}
	configuration.Archival.Visibility = config.VisibilityArchival{
		State: config.ArchivalEnabled, EnableRead: true,
		Provider: &config.VisibilityArchiverProvider{Filestore: store},
	}
	configuration.NamespaceDefaults.Archival.History.URI = localFileURI(filepath.Join(directory, "history"))
	configuration.NamespaceDefaults.Archival.Visibility.URI = localFileURI(filepath.Join(directory, "visibility"))
	return nil
}

func localFileURI(path string) string {
	return (&url.URL{Scheme: "file", Path: filepath.ToSlash(path)}).String()
}

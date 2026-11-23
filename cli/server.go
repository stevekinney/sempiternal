package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	uiconfig "github.com/temporalio/ui-server/v2/server/config"

	"go.temporal.io/server/chasm"
	"go.temporal.io/server/chasm/lib/activity"
	"go.temporal.io/server/chasm/lib/nexusoperation"
	"go.temporal.io/server/common/authorization"
	"go.temporal.io/server/common/cluster"
	"go.temporal.io/server/common/config"
	"go.temporal.io/server/common/dynamicconfig"
	"go.temporal.io/server/common/log"
	"go.temporal.io/server/common/membership/static"
	"go.temporal.io/server/common/persistence/serialization"
	"go.temporal.io/server/common/pprof"
	"go.temporal.io/server/common/primitives"
	"go.temporal.io/server/common/resource"
	"go.temporal.io/server/service/frontend"
	"go.temporal.io/server/service/history"
	"go.temporal.io/server/service/history/replication"
	"go.temporal.io/server/service/matching"
	"go.temporal.io/server/service/worker"
	"go.temporal.io/server/temporal"
	"go.uber.org/fx"
	"google.golang.org/grpc"
	"gopkg.in/yaml.v3"
)

const localServerHost = "127.0.0.1"

type localServerOptions struct {
	StandaloneUI           *standaloneUIOptions
	Port, UiPort           int
	Database               string
	PersistenceConfigFile  string
	JwksFile               string
	ArchiveDirectory       string
	ClusterName            string
	InitialFailoverVersion int64
	GlobalNamespaces       bool
	DynamicConfigFile      string
	UiOIDCConfig           string
	UiCodecEndpoint        string
	Namespaces             []string
	DynamicConfigValues    []string
	dynamicConfiguration   dynamicconfig.StaticClient
}

func localDynamicConfiguration() dynamicconfig.StaticClient {
	return dynamicconfig.StaticClient{
		dynamicconfig.HistoryCacheHostLevelMaxSize.Key():                         8096,
		dynamicconfig.FrontendMaxNamespaceVisibilityRPSPerInstance.Key():         100,
		activity.EnableStandaloneActivityOperatorCommands.Key():                  true,
		dynamicconfig.FrontendEnableBatchOperationsForStandaloneActivities.Key(): true,
		nexusoperation.Enabled.Key():                                             true,
	}
}

func (options *localServerOptions) configureDynamicOverrides() error {
	options.dynamicConfiguration = localDynamicConfiguration()
	for _, entry := range options.DynamicConfigValues {
		name, value, _ := strings.Cut(entry, "=")
		var decoded any
		if err := yaml.Unmarshal([]byte(value), &decoded); err != nil {
			return fmt.Errorf("parse dynamic configuration %s: %w", name, err)
		}
		options.dynamicConfiguration[dynamicconfig.MakeKey(name)] = decoded
	}
	return nil
}

func serveLocalTemporal(ctx context.Context, options localServerOptions, stdout io.Writer) (failure error) {
	if ctx.Err() != nil {
		return nil
	}
	var persistence config.Persistence
	var err error
	externalPersistence := options.PersistenceConfigFile != ""
	if externalPersistence {
		persistence, err = readPersistenceConfiguration(options.PersistenceConfigFile)
	} else {
		database := options.Database
		if database == "" {
			directory, err := os.MkdirTemp("", "temporal-local-")
			if err != nil {
				return err
			}
			defer os.RemoveAll(directory)
			database = filepath.Join(directory, "temporal.sqlite")
		}
		persistence, err = prepareSQLitePersistence(database, options.ClusterName, options.Namespaces)
	}
	if err != nil {
		return err
	}

	services := temporal.DefaultServices
	if options.JwksFile != "" {
		services = append(slices.Clone(services), string(primitives.InternalFrontendService))
	}
	configuredServices := make(map[string]config.Service, len(services))
	hosts := make(map[primitives.ServiceName]static.Hosts, len(services))
	listeners := make(map[primitives.ServiceName]net.Listener, len(services))
	defer func() {
		for _, listener := range listeners {
			_ = listener.Close()
		}
	}()
	for _, service := range services {
		requestedPort := 0
		if service == string(primitives.FrontendService) {
			requestedPort = options.Port
		}
		reservation, err := net.Listen("tcp4", net.JoinHostPort(localServerHost, strconv.Itoa(requestedPort)))
		if err != nil {
			return fmt.Errorf("reserve %s port: %w", service, err)
		}
		listeners[primitives.ServiceName(service)] = reservation
		configuredServices[service] = config.Service{RPC: config.RPC{
			BindOnIP: localServerHost,
			GRPCPort: reservation.Addr().(*net.TCPAddr).Port,
		}}
		hosts[primitives.ServiceName(service)] = static.SingleLocalHost(reservation.Addr().String())
	}
	frontendName := string(primitives.FrontendService)
	address := listeners[primitives.FrontendService].Addr().String()
	httpListener, err := net.Listen("tcp4", net.JoinHostPort(localServerHost, "0"))
	if err != nil {
		return fmt.Errorf("reserve frontend HTTP port: %w", err)
	}
	defer httpListener.Close()
	frontendService := configuredServices[frontendName]
	frontendService.RPC.HTTPPort = httpListener.Addr().(*net.TCPAddr).Port
	configuredServices[frontendName] = frontendService
	httpAddress := httpListener.Addr().String()
	clusterName := options.ClusterName
	configuration := &config.Config{
		Persistence: persistence,
		Services:    configuredServices,
		ClusterMetadata: &cluster.Config{
			EnableGlobalNamespace:    options.GlobalNamespaces,
			FailoverVersionIncrement: 10,
			MasterClusterName:        clusterName, CurrentClusterName: clusterName,
			ClusterInformation: map[string]cluster.ClusterInformation{
				clusterName: {Enabled: true, InitialFailoverVersion: options.InitialFailoverVersion, RPCAddress: address, HTTPAddress: httpAddress},
			},
		},
	}
	configuration.DCRedirectionPolicy.Policy = "noop"
	configuration.Archival.History.State = "disabled"
	configuration.Archival.Visibility.State = "disabled"
	configuration.NamespaceDefaults.Archival.History.State = "disabled"
	configuration.NamespaceDefaults.Archival.Visibility.State = "disabled"
	if options.ArchiveDirectory != "" {
		if err := configureLocalArchive(configuration, options.ArchiveDirectory); err != nil {
			return err
		}
	}
	logger := log.NewZapLogger(log.BuildZapLogger(log.Config{Level: "warn"}))
	serverOptions := []temporal.ServerOption{
		temporal.WithConfig(configuration),
		temporal.ForServices(services),
		temporal.WithStaticHosts(hosts),
		temporal.WithLogger(logger),
	}
	if options.DynamicConfigFile == "" {
		serverOptions = append(serverOptions, temporal.WithDynamicConfigClient(options.dynamicConfiguration))
	} else {
		configuration.DynamicConfigClient = &dynamicconfig.FileBasedClientConfig{
			Filepath: options.DynamicConfigFile, PollInterval: 10 * time.Second,
		}
	}
	namespaceAddress := address
	var namespaceTLS *tls.Config
	if options.JwksFile == "" {
		configuration.PublicClient.HostPort = address
		configuration.PublicClient.HTTPHostPort = httpAddress
	} else {
		authOptions, internode, err := localAuthentication(options.JwksFile, logger)
		if err != nil {
			return err
		}
		serverOptions = append(serverOptions, authOptions...)
		namespaceTLS = internode
		namespaceAddress = listeners[primitives.InternalFrontendService].Addr().String()
	}
	// Temporal constructs its frontend HTTP listener from the configured port.
	if err := httpListener.Close(); err != nil {
		return fmt.Errorf("release frontend HTTP port: %w", err)
	}
	server, err := temporal.NewServerFx(localServerModule(listeners), serverOptions...)
	if err != nil {
		return fmt.Errorf("configure local Temporal server: %w", err)
	}
	if ctx.Err() != nil {
		return nil
	}
	if err := server.Start(); err != nil {
		return fmt.Errorf("start local Temporal server: %w", err)
	}
	defer func() {
		if err := server.Stop(); err != nil {
			failure = errors.Join(failure, fmt.Errorf("stop local Temporal server: %w", err))
		}
	}()
	if err := waitForLocalTemporal(ctx, address, options.Namespaces, namespaceAddress, namespaceTLS, externalPersistence); err != nil {
		if ctx.Err() != nil && errors.Is(err, ctx.Err()) {
			return nil
		}
		return err
	}
	if ctx.Err() != nil {
		return nil
	}
	var uiURL string
	if options.UiPort != 0 {
		localUI, err := startLocalUI(ctx, address, options.UiPort, options.UiOIDCConfig, options.UiCodecEndpoint, uiconfig.TLS{})
		if err != nil {
			if ctx.Err() != nil && errors.Is(err, ctx.Err()) {
				return nil
			}
			return err
		}
		defer localUI.stop()
		uiURL = localUI.url
	}
	ready := struct {
		Address    string   `json:"address"`
		Namespaces []string `json:"namespaces"`
		UIURL      string   `json:"uiUrl,omitempty"`
	}{Address: address, Namespaces: options.Namespaces, UIURL: uiURL}
	if err := json.NewEncoder(stdout).Encode(ready); err != nil {
		return fmt.Errorf("report local Temporal address: %w", err)
	}
	<-ctx.Done()
	return nil
}

// Supply each service its already-bound socket so ephemeral port allocation and
// server startup use the same listener. The remaining providers are Temporal's.
func localServerModule(listeners map[primitives.ServiceName]net.Listener) fx.Option {
	service := func(name primitives.ServiceName, options ...fx.Option) any {
		return func(parameters temporal.ServiceProviderParamsCommon) (temporal.ServicesGroupOut, error) {
			app := fx.New(
				parameters.GetCommonServiceOptions(name),
				fx.Decorate(func() net.Listener { return listeners[name] }),
				fx.Options(options...),
			)
			return temporal.NewService(app, name, parameters.Logger), app.Err()
		}
	}
	providers := []any{
		temporal.NewServerFxImpl,
		temporal.ServerOptionsProvider,
		resource.ArchivalMetadataProvider,
		temporal.TaskCategoryRegistryProvider,
		temporal.ApplyClusterMetadataConfigProvider,
		service(primitives.FrontendService, frontend.Module, fx.Supply([]grpc.UnaryServerInterceptor(nil))),
		service(primitives.HistoryService, history.QueueModule, history.Module, replication.Module),
		service(primitives.MatchingService, matching.Module),
		service(primitives.WorkerService, worker.Module),
	}
	if listeners[primitives.InternalFrontendService] != nil {
		providers = append(providers, service(primitives.InternalFrontendService,
			frontend.Module, fx.Supply([]grpc.UnaryServerInterceptor(nil)),
			fx.Decorate(func() authorization.ClaimMapper { return authorization.NewInternalClaimMapper() }),
		))
	}
	return fx.Options(
		fx.Provide(providers...),
		dynamicconfig.Module,
		pprof.Module,
		temporal.TraceExportModule,
		chasm.Module,
		serialization.Module,
		temporal.FxLogAdapter,
		fx.Invoke(temporal.ServerLifetimeHooks),
	)
}

// withStdinLifetime lets a supervisor stop the process by closing its pipe.
func withStdinLifetime(ctx context.Context, stdin io.Reader) (context.Context, context.CancelCauseFunc) {
	lifetime, cancel := context.WithCancelCause(ctx)
	go func() {
		_, err := io.Copy(io.Discard, stdin)
		if err != nil {
			err = fmt.Errorf("read server lifetime pipe: %w", err)
		}
		cancel(err)
	}()
	return lifetime, cancel
}

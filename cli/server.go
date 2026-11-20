package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"go.temporal.io/api/workflowservice/v1"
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
	sqliteplugin "go.temporal.io/server/common/persistence/sql/sqlplugin/sqlite"
	"go.temporal.io/server/common/pprof"
	"go.temporal.io/server/common/primitives"
	"go.temporal.io/server/common/resource"
	"go.temporal.io/server/schema/sqlite"
	"go.temporal.io/server/service/frontend"
	"go.temporal.io/server/service/history"
	"go.temporal.io/server/service/history/replication"
	"go.temporal.io/server/service/matching"
	"go.temporal.io/server/service/worker"
	"go.temporal.io/server/temporal"
	"go.uber.org/fx"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/health/grpc_health_v1"
	"gopkg.in/yaml.v3"
)

const localServerHost = "127.0.0.1"

type localServerOptions struct {
	port, uiPort         int
	database             string
	jwksFile             string
	archiveDirectory     string
	dynamicConfigFile    string
	uiOIDCConfig         string
	namespaces           []string
	dynamicConfiguration dynamicconfig.StaticClient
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

func runServer(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("server start", flag.ContinueOnError)
	flags.SetOutput(stderr)
	options := localServerOptions{dynamicConfiguration: localDynamicConfiguration()}
	flags.IntVar(&options.port, "port", 7233, "Loopback gRPC port (0 picks an available port)")
	flags.IntVar(&options.uiPort, "ui-port", 0, "Loopback Web UI port (0 disables the UI)")
	flags.StringVar(&options.uiOIDCConfig, "ui-oidc-config", "", "Local YAML file with the Web UI OIDC provider settings")
	flags.StringVar(&options.database, "database", "", "SQLite file (defaults to a temporary database)")
	flags.StringVar(&options.jwksFile, "jwks-file", "", "Public JWKS file for local JWT authentication")
	flags.StringVar(&options.archiveDirectory, "archive-directory", "", "Directory for file-based History and Visibility archival")
	flags.StringVar(&options.dynamicConfigFile, "dynamic-config-file", "", "Temporal dynamic configuration YAML file")
	hasInlineOverrides := false
	flags.Func("dynamic-config-value", "Temporal dynamic configuration KEY=YAML_VALUE (repeatable)", func(input string) error {
		key, value, found := strings.Cut(input, "=")
		if !found || key == "" || strings.TrimSpace(key) != key || strings.TrimSpace(value) == "" {
			return fmt.Errorf("expected KEY=YAML_VALUE")
		}
		var decoded any
		if err := yaml.Unmarshal([]byte(value), &decoded); err != nil {
			return err
		}
		options.dynamicConfiguration[dynamicconfig.MakeKey(key)] = decoded
		hasInlineOverrides = true
		return nil
	})
	shutdownOnStdinClose := flags.Bool("shutdown-on-stdin-close", false, "Shut down when the parent closes stdin")
	flags.Func("namespace", "Namespace to provision (repeatable, defaults to default)", func(name string) error {
		if name == "" || strings.TrimSpace(name) != name {
			return fmt.Errorf("namespace must be nonempty and have no surrounding whitespace")
		}
		if !slices.Contains(options.namespaces, name) {
			options.namespaces = append(options.namespaces, name)
		}
		return nil
	})
	printUsage := func(out io.Writer) {
		fmt.Fprintln(out, "Usage: temporal server start [options]")
		flags.SetOutput(out)
		flags.PrintDefaults()
	}
	flags.Usage = func() { printUsage(stderr) }
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" {
		printUsage(stdout)
		return 0
	}
	if args[0] != "start" {
		printUsage(stderr)
		return 2
	}
	if slices.Contains(args[1:], "--help") || slices.Contains(args[1:], "-h") {
		flags.Usage = func() { printUsage(stdout) }
	}
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if flags.NArg() != 0 || options.port < 0 || options.port > 65535 || options.uiPort < 0 || options.uiPort > 65535 {
		fmt.Fprintln(stderr, "Expected named options and ports between 0 and 65535.")
		return 2
	}
	if options.uiOIDCConfig != "" && options.uiPort == 0 {
		fmt.Fprintln(stderr, "--ui-oidc-config requires --ui-port.")
		return 2
	}
	if hasInlineOverrides && options.dynamicConfigFile != "" {
		fmt.Fprintln(stderr, "Use either --dynamic-config-file or --dynamic-config-value.")
		return 2
	}
	if len(options.namespaces) == 0 {
		options.namespaces = []string{"default"}
	}
	if *shutdownOnStdinClose {
		lifetime, cancel := context.WithCancelCause(ctx)
		defer cancel(nil)
		ctx = lifetime
		go func() {
			_, err := io.Copy(io.Discard, stdin)
			if err != nil {
				err = fmt.Errorf("read server lifetime pipe: %w", err)
			}
			cancel(err)
		}()
	}
	if err := serveLocalTemporal(ctx, options, stdout); err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	if cause := context.Cause(ctx); cause != nil && !errors.Is(cause, context.Canceled) {
		fmt.Fprintln(stderr, cause)
		return 1
	}
	return 0
}

func serveLocalTemporal(ctx context.Context, options localServerOptions, stdout io.Writer) (failure error) {
	if ctx.Err() != nil {
		return nil
	}
	database := options.database
	if database == "" {
		directory, err := os.MkdirTemp("", "temporal-local-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(directory)
		database = filepath.Join(directory, "temporal.sqlite")
	}
	database, err := filepath.Abs(database)
	if err != nil {
		return err
	}

	services := temporal.DefaultServices
	if options.jwksFile != "" {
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
			requestedPort = options.port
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
	const clusterName = "active"
	sqlConfiguration := &config.SQL{
		PluginName:        sqliteplugin.PluginName,
		DatabaseName:      (&url.URL{Path: filepath.ToSlash(database)}).EscapedPath(),
		ConnectAttributes: map[string]string{"mode": "rwc", "journal_mode": "wal"},
	}
	if _, err := os.Stat(database); errors.Is(err, os.ErrNotExist) {
		if err := sqlite.SetupSchema(sqlConfiguration); err != nil {
			return fmt.Errorf("initialize SQLite database: %w", err)
		}
	} else if err != nil {
		return err
	}
	var namespaceConfigurations []*sqlite.NamespaceConfig
	for _, name := range options.namespaces {
		namespace, err := sqlite.NewNamespaceConfig(clusterName, name, false, nil)
		if err != nil {
			return err
		}
		namespaceConfigurations = append(namespaceConfigurations, namespace)
	}
	if err := sqlite.CreateNamespaces(sqlConfiguration, namespaceConfigurations...); err != nil {
		return err
	}

	const store = "sqlite"
	configuration := &config.Config{
		Persistence: config.Persistence{
			DefaultStore: store, VisibilityStore: store, NumHistoryShards: 1,
			DataStores: map[string]config.DataStore{store: {SQL: sqlConfiguration}},
		},
		Services: configuredServices,
		ClusterMetadata: &cluster.Config{
			FailoverVersionIncrement: 10,
			MasterClusterName:        clusterName, CurrentClusterName: clusterName,
			ClusterInformation: map[string]cluster.ClusterInformation{
				clusterName: {Enabled: true, InitialFailoverVersion: 1, RPCAddress: address, HTTPAddress: httpAddress},
			},
		},
	}
	configuration.DCRedirectionPolicy.Policy = "noop"
	configuration.Archival.History.State = "disabled"
	configuration.Archival.Visibility.State = "disabled"
	configuration.NamespaceDefaults.Archival.History.State = "disabled"
	configuration.NamespaceDefaults.Archival.Visibility.State = "disabled"
	if options.archiveDirectory != "" {
		if err := configureLocalArchive(configuration, options.archiveDirectory); err != nil {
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
	if options.dynamicConfigFile == "" {
		serverOptions = append(serverOptions, temporal.WithDynamicConfigClient(options.dynamicConfiguration))
	} else {
		configuration.DynamicConfigClient = &dynamicconfig.FileBasedClientConfig{
			Filepath: options.dynamicConfigFile, PollInterval: 10 * time.Second,
		}
	}
	namespaceAddress := address
	var namespaceTLS *tls.Config
	if options.jwksFile == "" {
		configuration.PublicClient.HostPort = address
		configuration.PublicClient.HTTPHostPort = httpAddress
	} else {
		authOptions, internode, err := localAuthentication(options.jwksFile, logger)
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
	if err := waitForLocalTemporal(ctx, address, options.namespaces, namespaceAddress, namespaceTLS); err != nil {
		if ctx.Err() != nil && errors.Is(err, ctx.Err()) {
			return nil
		}
		return err
	}
	if ctx.Err() != nil {
		return nil
	}
	var uiURL string
	if options.uiPort != 0 {
		localUI, err := startLocalUI(ctx, address, options.uiPort, options.uiOIDCConfig)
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
	}{Address: address, Namespaces: options.namespaces, UIURL: uiURL}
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

func waitForLocalTemporal(ctx context.Context, address string, namespaces []string, namespaceAddress string, namespaceTLS *tls.Config) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	connection, err := grpc.NewClient(address, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return err
	}
	defer connection.Close()
	health := grpc_health_v1.NewHealthClient(connection)
	namespaceConnection := connection
	if namespaceTLS != nil {
		namespaceConnection, err = grpc.NewClient(namespaceAddress, grpc.WithTransportCredentials(credentials.NewTLS(namespaceTLS)))
		if err != nil {
			return err
		}
		defer namespaceConnection.Close()
	}
	workflows := workflowservice.NewWorkflowServiceClient(namespaceConnection)
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		response, err := health.Check(ctx, &grpc_health_v1.HealthCheckRequest{})
		if err == nil && response.GetStatus() == grpc_health_v1.HealthCheckResponse_SERVING {
			for _, namespace := range namespaces {
				_, err = workflows.DescribeNamespace(ctx, &workflowservice.DescribeNamespaceRequest{Namespace: namespace})
				if err != nil {
					break
				}
			}
			if err == nil {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("wait for Temporal frontend at %s: %w (last RPC error: %v)", address, ctx.Err(), err)
		case <-ticker.C:
		}
	}
}

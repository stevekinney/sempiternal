//go:build js && wasm

package main

import (
	"database/sql"
	"fmt"
	"net"

	_ "github.com/ncruces/go-sqlite3/vfs/memdb"
	otelresource "go.opentelemetry.io/otel/sdk/resource"
	"go.temporal.io/sdk/worker"
	"go.temporal.io/server/chasm"
	_ "go.temporal.io/server/chasm/lib/activity"
	_ "go.temporal.io/server/chasm/lib/nexusoperation"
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
	workerservice "go.temporal.io/server/service/worker"
	"go.temporal.io/server/temporal"
	"go.uber.org/fx"
	"google.golang.org/grpc"
)

const (
	namespace   = "default"
	clusterName = "active"
	loopback    = "127.0.0.1"
)

func startServer(checksum string) (string, error) {
	worker.SetBinaryChecksum(checksum)
	const database = "/playground.db"
	// Named in-memory SQLite databases exist while at least one connection is open.
	anchor, err := sql.Open("sqlite3", "file:"+database+"?vfs=memdb")
	if err != nil {
		return "", err
	}
	defer anchor.Close()
	if err := anchor.Ping(); err != nil {
		return "", err
	}
	storage := &config.SQL{
		PluginName: sqliteplugin.PluginName, DatabaseName: database,
		ConnectAttributes: map[string]string{"vfs": "memdb"},
	}
	if err := sqlite.SetupSchema(storage); err != nil {
		return "", fmt.Errorf("initialize SQLite schema: %w", err)
	}
	preconfigured, err := sqlite.NewNamespaceConfig(clusterName, namespace, false, nil)
	if err != nil {
		return "", err
	}
	if err := sqlite.CreateNamespaces(storage, preconfigured); err != nil {
		return "", fmt.Errorf("provision namespace: %w", err)
	}

	hosts := make(map[primitives.ServiceName]static.Hosts)
	listeners := make(map[primitives.ServiceName]net.Listener)
	services := make(map[string]config.Service)
	for _, name := range temporal.DefaultServices {
		listener, err := net.Listen("tcp4", loopback+":0")
		if err != nil {
			for _, opened := range listeners {
				_ = opened.Close()
			}
			return "", err
		}
		listeners[primitives.ServiceName(name)] = listener
		hosts[primitives.ServiceName(name)] = static.SingleLocalHost(listener.Addr().String())
		services[name] = config.Service{RPC: config.RPC{
			BindOnIP: loopback, GRPCPort: listener.Addr().(*net.TCPAddr).Port,
		}}
	}
	started := false
	defer func() {
		if !started {
			for _, listener := range listeners {
				_ = listener.Close()
			}
		}
	}()
	address := listeners[primitives.FrontendService].Addr().String()
	httpListener, err := net.Listen("tcp4", loopback+":0")
	if err != nil {
		return "", err
	}
	httpAddress := httpListener.Addr().String()
	frontendName := string(primitives.FrontendService)
	frontendConfiguration := services[frontendName]
	frontendConfiguration.RPC.HTTPPort = httpListener.Addr().(*net.TCPAddr).Port
	services[frontendName] = frontendConfiguration
	// The frontend opens this port inside the same emulated network as gRPC.
	if err := httpListener.Close(); err != nil {
		return "", err
	}
	configuration := &config.Config{
		Persistence: config.Persistence{
			DefaultStore: "sqlite", VisibilityStore: "sqlite", NumHistoryShards: 1,
			DataStores: map[string]config.DataStore{"sqlite": {SQL: storage}},
		},
		Services: services,
		ClusterMetadata: &cluster.Config{
			FailoverVersionIncrement: 10, MasterClusterName: clusterName, CurrentClusterName: clusterName,
			ClusterInformation: map[string]cluster.ClusterInformation{
				clusterName: {Enabled: true, InitialFailoverVersion: 1, RPCAddress: address, HTTPAddress: httpAddress},
			},
		},
	}
	configuration.PublicClient.HostPort = address
	configuration.PublicClient.HTTPHostPort = httpAddress
	configuration.DCRedirectionPolicy.Policy = "noop"
	configuration.Archival.History.State = "disabled"
	configuration.Archival.Visibility.State = "disabled"
	configuration.NamespaceDefaults.Archival.History.State = "disabled"
	configuration.NamespaceDefaults.Archival.Visibility.State = "disabled"

	server, err := temporal.NewServerFx(browserServerModule(listeners),
		temporal.WithConfig(configuration),
		temporal.ForServices(temporal.DefaultServices),
		temporal.WithStaticHosts(hosts),
		temporal.WithLogger(log.NewZapLogger(log.BuildZapLogger(log.Config{Level: "warn"}))),
		temporal.WithDynamicConfigClient(dynamicconfig.StaticClient{
			dynamicconfig.EnableServerVersionCheck.Key(): false,
		}),
	)
	if err != nil {
		return "", err
	}
	if err := server.Start(); err != nil {
		return "", err
	}
	started = true
	return address, nil
}

func browserServerModule(listeners map[primitives.ServiceName]net.Listener) fx.Option {
	service := func(name primitives.ServiceName, options ...fx.Option) any {
		return func(parameters temporal.ServiceProviderParamsCommon) (temporal.ServicesGroupOut, error) {
			app := fx.New(
				parameters.GetCommonServiceOptions(name),
				fx.Decorate(func() net.Listener { return listeners[name] }),
				fx.Replace(otelresource.Empty(), resource.HostName("browser")),
				fx.Options(options...),
			)
			return temporal.NewService(app, name, parameters.Logger), app.Err()
		}
	}
	return fx.Options(
		fx.Provide(
			temporal.NewServerFxImpl, temporal.ServerOptionsProvider,
			resource.ArchivalMetadataProvider, temporal.TaskCategoryRegistryProvider,
			temporal.ApplyClusterMetadataConfigProvider,
			service(primitives.FrontendService, frontend.Module, fx.Supply([]grpc.UnaryServerInterceptor(nil))),
			service(primitives.HistoryService, history.QueueModule, history.Module, replication.Module),
			service(primitives.MatchingService, matching.Module),
			service(primitives.WorkerService, workerservice.Module),
		),
		dynamicconfig.Module, pprof.Module, temporal.TraceExportModule, chasm.Module,
		serialization.Module, temporal.FxLogAdapter, fx.Invoke(temporal.ServerLifetimeHooks),
	)
}

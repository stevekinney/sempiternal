package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"go.temporal.io/api/workflowservice/v1"
	"go.temporal.io/server/common/config"
	"go.temporal.io/server/common/log"
	"go.temporal.io/server/common/persistence/sql"
	sqliteplugin "go.temporal.io/server/common/persistence/sql/sqlplugin/sqlite"
	"go.temporal.io/server/common/resolver"
	"go.temporal.io/server/schema/sqlite"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	grpc_health_v1 "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/durationpb"
	"gopkg.in/yaml.v3"
)

// Decode only the persistence section consumed by Temporal's embedded server.
func readPersistenceConfiguration(path string) (config.Persistence, error) {
	file, err := os.Open(path)
	if err != nil {
		return config.Persistence{}, fmt.Errorf("open persistence configuration: %w", err)
	}
	defer file.Close()

	var document struct {
		Persistence *config.Persistence `yaml:"persistence"`
	}
	decoder := yaml.NewDecoder(file)
	decoder.KnownFields(true)
	var extra yaml.Node
	if decoder.Decode(&document) != nil || document.Persistence == nil || decoder.Decode(&extra) != io.EOF {
		// YAML decoding errors may include values such as database passwords.
		return config.Persistence{}, errors.New("expected one YAML document containing a valid Temporal persistence section")
	}
	persistence := *document.Persistence
	if persistence.DefaultStore == "" || persistence.NumHistoryShards < 1 {
		return config.Persistence{}, errors.New("persistence requires defaultStore and a positive numHistoryShards")
	}
	if err := persistence.Validate(); err != nil {
		return config.Persistence{}, err
	}
	if primary := persistence.DataStores[persistence.DefaultStore]; primary.SQL == nil && primary.Cassandra == nil {
		return config.Persistence{}, errors.New("the Workflow state store must use SQL or Cassandra")
	}
	for _, name := range []string{persistence.VisibilityStore, persistence.SecondaryVisibilityStore} {
		store := persistence.DataStores[name]
		if name != "" && store.SQL == nil && store.Elasticsearch == nil {
			return config.Persistence{}, fmt.Errorf("Visibility store %q must use SQL, Elasticsearch, or OpenSearch", name)
		}
	}
	for _, name := range []string{persistence.DefaultStore, persistence.VisibilityStore, persistence.SecondaryVisibilityStore} {
		store := persistence.DataStores[name]
		if store.SQL != nil && store.SQL.PluginName == sqliteplugin.PluginName {
			return config.Persistence{}, errors.New("configure SQLite with --database")
		}
	}
	// Temporal's startup verifier checks the Workflow state and primary Visibility stores.
	// Apply the same version check to an explicitly configured secondary SQL store.
	if persistence.SecondaryVisibilityStore != "" {
		secondary := config.Persistence{
			VisibilityStore: persistence.SecondaryVisibilityStore,
			DataStores:      persistence.DataStores,
		}
		if err := sql.VerifyCompatibleVersion(secondary, resolver.NewNoopResolver(), log.NewNoopLogger()); err != nil {
			return config.Persistence{}, fmt.Errorf("secondary Visibility schema compatibility check failed: %w", err)
		}
	}
	return persistence, nil
}

func prepareSQLitePersistence(database, clusterName string, namespaces []string) (config.Persistence, error) {
	database, err := filepath.Abs(database)
	if err != nil {
		return config.Persistence{}, err
	}
	storage := &config.SQL{
		PluginName:        sqliteplugin.PluginName,
		DatabaseName:      (&url.URL{Path: filepath.ToSlash(database)}).EscapedPath(),
		ConnectAttributes: map[string]string{"mode": "rwc", "journal_mode": "wal"},
	}
	if _, err := os.Stat(database); errors.Is(err, os.ErrNotExist) {
		if err := sqlite.SetupSchema(storage); err != nil {
			return config.Persistence{}, fmt.Errorf("initialize SQLite database: %w", err)
		}
	} else if err != nil {
		return config.Persistence{}, err
	}
	configured := make([]*sqlite.NamespaceConfig, 0, len(namespaces))
	for _, name := range namespaces {
		namespace, err := sqlite.NewNamespaceConfig(clusterName, name, false, nil)
		if err != nil {
			return config.Persistence{}, err
		}
		configured = append(configured, namespace)
	}
	if err := sqlite.CreateNamespaces(storage, configured...); err != nil {
		return config.Persistence{}, err
	}
	const store = "sqlite"
	return config.Persistence{
		DefaultStore: store, VisibilityStore: store, NumHistoryShards: 1,
		DataStores: map[string]config.DataStore{store: {SQL: storage}},
	}, nil
}

func waitForLocalTemporal(ctx context.Context, address string, namespaces []string, namespaceAddress string, namespaceTLS *tls.Config, provisionNamespaces bool) error {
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
	registered := map[string]bool{}
	for {
		response, err := health.Check(ctx, &grpc_health_v1.HealthCheckRequest{})
		if err == nil && response.GetStatus() == grpc_health_v1.HealthCheckResponse_SERVING {
			for _, namespace := range namespaces {
				_, err = workflows.DescribeNamespace(ctx, &workflowservice.DescribeNamespaceRequest{Namespace: namespace})
				if provisionNamespaces && !registered[namespace] && status.Code(err) == codes.NotFound {
					_, registrationErr := workflows.RegisterNamespace(ctx, &workflowservice.RegisterNamespaceRequest{
						Namespace:                        namespace,
						WorkflowExecutionRetentionPeriod: durationpb.New(24 * time.Hour),
					})
					switch status.Code(registrationErr) {
					case codes.OK, codes.AlreadyExists:
						registered[namespace] = true
					case codes.Unavailable, codes.DeadlineExceeded:
						err = registrationErr
					default:
						return fmt.Errorf("register namespace %q: %w", namespace, registrationErr)
					}
				}
				if err == nil && provisionNamespaces {
					// DescribeNamespace reads persistence directly. A Visibility read also
					// requires the namespace to be known to the frontend's registry.
					_, err = workflows.ListWorkflowExecutions(ctx, &workflowservice.ListWorkflowExecutionsRequest{
						Namespace: namespace,
						PageSize:  1,
					})
				}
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

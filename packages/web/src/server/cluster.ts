import type { Connection } from '@temporalio/client';
import proto from '@temporalio/proto';
import { clusterOperations as cluster } from '../operations/cluster.js';
import { TemporalOperationError } from '../protocol.js';
import { normalizeMessage } from './protobuf.js';
import { accepted, createRpcAdapters, cursor, token } from './rpc.js';

export function createClusterOperations(
  connection: Pick<
    Connection,
    'operatorService' | 'withAbortSignal' | 'withDeadline'
  >,
) {
  const { page, command } = createRpcAdapters(connection);
  const { operatorService } = connection;
  const { ListClustersResponse } = proto.temporal.api.operatorservice.v1;
  return [
    page(cluster.list, async ({ pageSize, cursor: continuation }) => {
      const response = await operatorService.listClusters({
        pageSize,
        nextPageToken: token(continuation),
      });
      const next = cursor(response.nextPageToken);
      if (next && next === continuation)
        throw new TemporalOperationError({
          code: 'INVALID_RESPONSE',
          operationId: cluster.list.descriptor.id,
          message: 'Temporal returned a cluster cursor that did not advance.',
          retry: 'do-not-retry',
          outcome: 'rejected',
        });
      return {
        entries: cluster.list.output.shape.entries.parse(
          response.clusters.map((metadata) => ({
            name: metadata.clusterName,
            id: metadata.clusterId,
            address: metadata.address,
            httpAddress: metadata.httpAddress || undefined,
            initialFailoverVersion:
              metadata.initialFailoverVersion?.toString() ?? '0',
            historyShardCount: metadata.historyShardCount,
            connectionEnabled: metadata.isConnectionEnabled ?? false,
            replicationEnabled: metadata.isReplicationEnabled ?? false,
          })),
        ),
        cursor: next,
        observation: normalizeMessage(ListClustersResponse, response),
      };
    }),
    command(
      cluster.connect,
      async ({ address, connectionEnabled, replicationEnabled }, _, send) => {
        await send(() =>
          operatorService.addOrUpdateRemoteCluster({
            frontendAddress: address,
            enableRemoteClusterConnection: connectionEnabled,
            enableReplication: replicationEnabled,
          }),
        );
        return accepted({});
      },
    ),
    command(cluster.remove, async ({ clusterName }, _, send) => {
      await send(() => operatorService.removeRemoteCluster({ clusterName }));
      return accepted({});
    }),
  ];
}

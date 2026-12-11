// The gateway operations this page uses, and nothing else. Connecting a cluster is not here
// because the design draws no form for its address and flags.
import { clusterOperations, namespaceOperations } from 'sempiternal-web';
import type { z } from 'zod';

export const listClusters = clusterOperations.list;
/** `server.cluster-info`: the cluster this connection is talking to, which names the "This server" row. */
export const removeCluster = clusterOperations.remove;
export const describeThisServer = namespaceOperations.clusterInformation;

export type Cluster = z.output<
  typeof clusterOperations.list.output
>['entries'][number];

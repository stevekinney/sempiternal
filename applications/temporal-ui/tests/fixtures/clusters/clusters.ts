// Stubbed clusters and the gateway handlers that serve them, validated against each operation's
// output schema by the stub, so a drifting fixture throws.

import {
  capabilityHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

const cluster = (
  name: string,
  id: string,
  connectionEnabled: boolean,
  replicationEnabled: boolean,
) => ({
  name,
  id,
  address: `${name}.internal:7233`,
  initialFailoverVersion: '1',
  historyShardCount: 4,
  connectionEnabled,
  replicationEnabled,
});

export const thisCluster = cluster('active', 'id-active', true, true);
export const notReplicating = cluster('standby-west', 'id-west', true, false);
export const replicating = cluster('standby-east', 'id-east', true, true);

export const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});

export const serverInformation = (clusterId = 'id-active') => ({
  serverVersion: '1.30.0',
  clusterId,
  clusterName: 'active',
  historyShardCount: 4,
  persistenceStore: 'sqlite',
  visibilityStore: 'sqlite',
  initialFailoverVersion: '1',
  failoverVersionIncrement: '10',
  supportedClients: {},
  observation: {},
});

export const clusterHandlers = (
  entries: object[] = [thisCluster, notReplicating, replicating],
): StubHandlers => ({
  'connection.capabilities': capabilityHandler('direct'),
  'cluster.list': () => ({ data: listing(entries) }),
  'server.cluster-info': () => ({ data: serverInformation() }),
});

export const digest =
  '9f3ac1d27b6e4508a1f0c3de82b794a65d0e1f7c3b8a2946e5d1c07fa3b86d24';

/** The sealed plan `plan.prepare` and `plan.show` return for whichever request they were given. */
export function planHandlers(apply: StubHandlers[string]): StubHandlers {
  const plan = (request: unknown) => ({
    version: 1,
    connectionId: 'local',
    request,
    selection: { type: 'exact', count: 1 },
    preconditions: [],
    preparedAt: Date.now(),
    expiresAt: Date.now() + 5 * 60_000,
    limitations: [],
    digest,
  });
  return {
    'plan.prepare': (input) => ({
      data: plan((input as { request: unknown }).request),
    }),
    'plan.show': (input) => ({ data: (input as { plan: unknown }).plan }),
    'plan.apply': apply,
  };
}

export const accepted = () => ({
  data: { outcome: 'accepted', observation: {} },
});

// Stubbed Nexus endpoints and the gateway handlers that serve them, validated against each
// operation's output schema by the stub, so a drifting fixture throws.

import {
  capabilityHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

const text = (value: string) => Buffer.from(value, 'utf8').toString('base64');

export const workerEndpoint = {
  id: 'endpoint-payments',
  version: '4',
  name: 'payments',
  description: {
    metadata: { encoding: text('json/plain') },
    data: text('"Charges and refunds"'),
  },
  target: {
    type: 'worker' as const,
    namespace: 'payments',
    taskQueue: 'payments-nexus',
  },
};

export const externalEndpoint = {
  id: 'endpoint-notifications',
  version: '1',
  name: 'notifications',
  description: {
    metadata: { encoding: text('json/plain') },
    data: text('"Email and SMS"'),
  },
  target: {
    type: 'external' as const,
    url: 'https://notify.internal/nexus',
  },
};

/** An identifier with a slash, a percent sign, a space and a non-ASCII character. */
export const awkwardEndpoint = {
  id: 'team/100% é ep',
  version: '2',
  name: 'awkward',
  target: {
    type: 'worker' as const,
    namespace: 'orders',
    taskQueue: 'inventory-nexus',
  },
};

export type StubbedEndpoint =
  typeof workerEndpoint | typeof externalEndpoint | typeof awkwardEndpoint;

export const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});

export const endpointHandlers = (
  entries: object[] = [workerEndpoint, externalEndpoint],
): StubHandlers => ({
  'connection.capabilities': capabilityHandler('direct'),
  'nexus-endpoint.list': () => ({ data: listing(entries) }),
  'nexus-endpoint.describe': (input) => {
    const { endpointId } = input as { endpointId: string };
    const endpoint = entries.find(
      (entry) => (entry as { id: string }).id === endpointId,
    );
    return endpoint === undefined
      ? {
          error: {
            code: 'NOT_FOUND',
            message: 'No such endpoint.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        }
      : { data: { endpoint, observation: {} } };
  },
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

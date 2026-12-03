// The gateway answers the namespaces specs share: a connection with registered, archived and
// deleting namespaces, and the capability result each spec wants. Shapes are validated against the
// operation output schemas by the gateway stub.

import {
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

export function description(
  name: string,
  options: {
    state?: 'registered' | 'deleted' | 'deprecated';
    retentionDays?: number;
    archiveUri?: string;
    description?: string;
  } = {},
) {
  const state = options.state ?? 'registered';
  return {
    namespaceInfo: {
      id: `id-${name}`,
      name,
      description: options.description ?? '',
      ownerEmail: '',
      state,
      stateCode: state === 'registered' ? 1 : state === 'deprecated' ? 2 : 3,
    },
    isGlobal: false,
    historyArchival:
      options.archiveUri === undefined
        ? { state: 'disabled', stateCode: 2 }
        : { state: 'enabled', stateCode: 1, uri: options.archiveUri },
    visibilityArchival: { state: 'disabled', stateCode: 2 },
    retention: {
      seconds: String(86_400 * (options.retentionDays ?? 3)),
      nanos: 0,
    },
    observation: {},
  };
}

export const connectionNamespaces = [
  description('default', {
    description: 'Created by the local server',
  }),
  description('orders', {
    retentionDays: 30,
    archiveUri: 'file://archive/orders',
    description: 'Order fulfillment',
  }),
  description('lab', {
    retentionDays: 1,
    description: 'History Lens Lab captures',
  }),
  description('legacy-billing', {
    state: 'deleted',
    retentionDays: 7,
    description: 'Being removed',
  }),
];

export function listHandler(
  entries: readonly unknown[] = connectionNamespaces,
): StubHandlers {
  return { 'namespace.list': () => ({ data: { entries, observation: {} } }) };
}

/** `connection.capabilities` for `namespace.delete`, with a result chosen per namespace. */
export function capabilityHandler(
  entryFor: (namespace: string) => Record<string, unknown> = () => ({}),
): StubHandlers {
  return {
    'connection.capabilities': (input) => {
      const { namespace } = input as { namespace: string };
      return {
        data: {
          observedAt: Date.now(),
          checks: [
            {
              operation: 'namespace.delete',
              installation: 'installed',
              authorization: 'allowed',
              capability: { state: 'supported', maturity: 'stable' },
              dispatch: 'direct',
              ...entryFor(namespace),
            },
          ],
        },
      };
    },
  };
}

export function planFor(
  namespace: string,
  options: { expiresInMs?: number } = {},
) {
  const preparedAt = Date.now();
  return {
    version: 1,
    connectionId: 'local',
    request: { operation: 'namespace.delete', input: { namespace } },
    selection: { type: 'exact', count: 1 },
    // What the gateway records for namespace.delete: the namespace it read, with its state code
    // (1 is registered), and the one limitation every plan carries.
    preconditions: [
      {
        resource: { kind: 'namespace', connectionId: 'local', namespace },
        namespaceId: `id-${namespace}`,
        stateCode: 1,
      },
    ],
    preparedAt,
    expiresAt: preparedAt + (options.expiresInMs ?? 5 * 60_000),
    limitations: [
      'Temporal can change a target after this precondition check. Apply is not atomic.',
    ],
    digest: '9f3ac1d27b6e4508a1f0c3de82b794a65d0e1f7c3b8a2946e5d1c07fa3b86d24',
  };
}

export function planHandlers(
  apply: () => StubAnswer,
  options: { expiresInMs?: number } = {},
): StubHandlers {
  let target = '';
  return {
    'plan.prepare': (input) => {
      target = (input as { request: { input: { namespace: string } } }).request
        .input.namespace;
      return { data: planFor(target, options) };
    },
    'plan.show': () => ({ data: planFor(target, options) }),
    'plan.apply': apply,
  };
}

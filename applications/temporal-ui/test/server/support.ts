import { workflowOperations } from 'sempiternal-web';
import {
  createOperationExecutor,
  installOperation,
  type OperationExecutor,
} from 'sempiternal-web/server';
import {
  createConnectionRegistry,
  type GatewayConnection,
} from '../../src/lib/server/connections.js';

export const origin = 'http://127.0.0.1:5173';

export function envelope(
  operation: string,
  input: unknown,
  context = { connectionId: 'local', authorizationKey: 'key-1' },
) {
  return { version: 1, operation, context, input };
}

export function post(
  body: unknown,
  options: { origin?: string | null; connectionId?: string } = {},
): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (options.origin !== null) headers.origin = options.origin ?? origin;
  return new Request(`${origin}/temporal/${options.connectionId ?? 'local'}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

export function connectionWith(
  executor: OperationExecutor,
  settings: Partial<GatewayConnection['settings']> = {},
): GatewayConnection & { closed: number } {
  const connection = {
    id: 'local',
    settings: {
      cluster: false,
      namespace: 'default',
      address: '127.0.0.1:7233',
      ...settings,
    },
    executor,
    closed: 0,
    async close() {
      connection.closed += 1;
    },
  };
  return connection;
}

export function registryFor(connection: GatewayConnection) {
  return createConnectionRegistry(async (id) =>
    id === connection.id ? connection : undefined,
  );
}

/** A real executor with only the count read installed, whose handler records what it was asked. */
export function countingExecutor() {
  const seen: {
    namespace: string;
    connectionId: string;
    authorizationKey: string;
  }[] = [];
  const executor = createOperationExecutor([
    installOperation(
      workflowOperations.count,
      async ({ criteria }, { request }) => {
        seen.push({ namespace: criteria.namespace, ...request.scope });
        return { count: '3', groups: [], observation: {} };
      },
    ),
  ]);
  return { executor, seen };
}

export const countInput = (namespace = 'default') => ({
  criteria: { namespace, query: '' },
});

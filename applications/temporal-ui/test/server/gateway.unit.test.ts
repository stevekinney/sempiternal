import { describe, expect, test, vi } from 'vitest';
import { workflowOperations } from 'sempiternal-web';
import {
  createOperationExecutor,
  createTemporalOperator,
  installOperation,
  type OperationExecutor,
} from 'sempiternal-web/server';
import type { Client } from '@temporalio/client';
import { createConnectionRegistry } from '../../src/lib/server/connections.js';
import {
  localTrustAuthorization,
  type GatewayAuthorization,
} from '../../src/lib/server/authorization.js';
import {
  createGatewayHandler,
  maximumRequestBytes,
} from '../../src/lib/server/gateway.js';
import { registerShutdown } from '../../src/lib/server/shutdown.js';
import {
  connectionWith,
  countInput,
  countingExecutor,
  envelope,
  origin,
  post,
  registryFor,
} from './support.js';

const request = (
  handler: ReturnType<typeof createGatewayHandler>,
  body: Request,
  sessionKey: string | null = 'key-1',
  connectionId = 'local',
) =>
  handler({
    request: body,
    connectionId,
    origin,
    sessionKey: sessionKey ?? undefined,
  });

const body = async (response: Response) =>
  (await response.json()) as {
    ok: boolean;
    error?: { code: string; outcome: string };
    data?: unknown;
  };

describe('gateway route handler', () => {
  test('a count envelope reaches the executor with the path connection, the cookie key and the claimed namespace', async () => {
    const { executor, seen } = countingExecutor();
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    const response = await request(
      handler,
      post(envelope('workflow.count', countInput('orders'))),
    );
    expect(response.status).toBe(200);
    expect(await body(response)).toMatchObject({
      ok: true,
      data: { count: '3' },
    });
    expect(seen).toEqual([
      { namespace: 'orders', connectionId: 'local', authorizationKey: 'key-1' },
    ]);
  });

  test('a recording executor is called with the authenticated scope, not the claimed one alone', async () => {
    const calls: { id: string; claimed: unknown; scope: unknown }[] = [];
    const executor = {
      descriptor: () => ({ behavior: 'read' }),
      execute: async (
        id: string,
        _input: unknown,
        claimed: unknown,
        context: { scope: unknown },
      ) => {
        calls.push({ id, claimed, scope: context.scope });
        return { version: 1, ok: true, data: {} };
      },
    } as unknown as OperationExecutor;
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    await request(
      handler,
      post(envelope('workflow.count', countInput())),
      'cookie-key',
    );
    expect(calls).toEqual([
      {
        id: 'workflow.count',
        claimed: { connectionId: 'local', authorizationKey: 'key-1' },
        scope: { connectionId: 'local', authorizationKey: 'cookie-key' },
      },
    ]);
  });

  test('a claimed connection or key that differs from the authenticated scope is UNAUTHENTICATED and reaches no client', async () => {
    let clientCalls = 0;
    const client = new Proxy(
      {},
      { get: () => (clientCalls += 1) },
    ) as unknown as Client;
    const { executor } = createTemporalOperator(client, { identity: 'test' });
    clientCalls = 0;
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    for (const context of [
      { connectionId: 'other', authorizationKey: 'key-1' },
      { connectionId: 'local', authorizationKey: 'not-the-key' },
    ]) {
      const response = await request(
        handler,
        post(envelope('workflow.count', countInput(), context)),
      );
      expect((await body(response)).error?.code).toBe('UNAUTHENTICATED');
    }
    expect(clientCalls).toBe(0);
  });

  test('a path connection that is not in the registry is UNAUTHENTICATED', async () => {
    const { executor } = countingExecutor();
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    const response = await request(
      handler,
      post(envelope('workflow.count', countInput()), {
        connectionId: 'unknown',
      }),
      'key-1',
      'unknown',
    );
    expect(response.status).toBe(401);
    expect((await body(response)).error?.code).toBe('UNAUTHENTICATED');
  });

  test('a request without a session cookie is UNAUTHENTICATED', async () => {
    const { executor, seen } = countingExecutor();
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    const response = await request(
      handler,
      post(envelope('workflow.count', countInput())),
      null,
    );
    expect((await body(response)).error?.code).toBe('UNAUTHENTICATED');
    expect(seen).toEqual([]);
  });

  test('rotating the session cookie makes the old authorization key UNAUTHENTICATED', async () => {
    const { executor, seen } = countingExecutor();
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    expect(
      (
        await request(
          handler,
          post(envelope('workflow.count', countInput())),
          'key-1',
        )
      ).status,
    ).toBe(200);
    const rotated = await request(
      handler,
      post(envelope('workflow.count', countInput())),
      'key-2',
    );
    expect((await body(rotated)).error?.code).toBe('UNAUTHENTICATED');
    expect(seen).toHaveLength(1);
  });

  test('a command without an Origin header is FORBIDDEN', async () => {
    const executed = vi.fn();
    const executor = {
      descriptor: () => ({ behavior: 'command' }),
      execute: executed,
    } as unknown as OperationExecutor;
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    const response = await request(
      handler,
      post(envelope('workflow.terminate', {}), { origin: null }),
    );
    expect(response.status).toBe(403);
    expect((await body(response)).error?.code).toBe('FORBIDDEN');
    expect(executed).not.toHaveBeenCalled();
  });

  test('a body above 1 MiB is INVALID_INPUT before any executor call', async () => {
    const executed = vi.fn();
    const executor = {
      descriptor: () => ({ behavior: 'read' }),
      execute: executed,
    } as unknown as OperationExecutor;
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
    });
    const oversized = JSON.stringify(
      envelope('workflow.count', {
        criteria: {
          namespace: 'default',
          query: 'x'.repeat(maximumRequestBytes + 1),
        },
      }),
    );
    const response = await request(handler, post(oversized));
    expect((await body(response)).error?.code).toBe('INVALID_INPUT');
    expect(executed).not.toHaveBeenCalled();
  });
});

describe('local trust authorization', () => {
  const check = (
    resource: object,
    operation = { id: 'workflow.count', family: 'workflow' },
  ) =>
    localTrustAuthorization({ connectionId: 'local', permitsCluster: false })({
      resource,
      operation,
      input: {},
      signal: new AbortController().signal,
    } as never);

  test('allows any namespace on the request connection, including one the profile does not name', () => {
    expect(
      check({ kind: 'namespace', connectionId: 'local', namespace: 'default' }),
    ).toBe('allowed');
    expect(
      check({
        kind: 'namespace',
        connectionId: 'local',
        namespace: 'not-in-the-profile',
      }),
    ).toBe('allowed');
  });

  test('denies a resource that carries another connection', () => {
    expect(
      check({ kind: 'namespace', connectionId: 'other', namespace: 'default' }),
    ).toBe('forbidden');
    expect(check({ kind: 'connection', connectionId: 'other' })).toBe(
      'forbidden',
    );
  });

  test('allows connection-level resources, and denies the cluster operations unless the profile permits them', () => {
    expect(check({ kind: 'connection', connectionId: 'local' })).toBe(
      'allowed',
    );
    expect(
      check(
        { kind: 'connection', connectionId: 'local' },
        { id: 'cluster.list', family: 'cluster' },
      ),
    ).toBe('forbidden');
    const permitted = localTrustAuthorization({
      connectionId: 'local',
      permitsCluster: true,
    });
    expect(
      permitted({
        resource: { kind: 'connection', connectionId: 'local' },
        operation: { id: 'cluster.list', family: 'cluster' },
        input: {},
        signal: new AbortController().signal,
      } as never),
    ).toBe('allowed');
  });

  test('a claimed namespace outside the profile is still allowed end to end, which is the documented limit of local trust', async () => {
    const { executor, seen } = countingExecutor();
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor, { namespace: 'default' })),
    });
    const response = await request(
      handler,
      post(
        envelope(
          'workflow.count',
          countInput('a-namespace-the-profile-never-names'),
        ),
      ),
    );
    expect(response.status).toBe(200);
    expect(seen[0]?.namespace).toBe('a-namespace-the-profile-never-names');
  });

  test('is replaceable: an injected denying hook turns the same request into FORBIDDEN', async () => {
    const { executor, seen } = countingExecutor();
    const deny: GatewayAuthorization = () => () => 'forbidden';
    const handler = createGatewayHandler({
      registry: registryFor(connectionWith(executor)),
      authorization: deny,
    });
    const response = await request(
      handler,
      post(envelope('workflow.count', countInput())),
    );
    expect((await body(response)).error?.code).toBe('FORBIDDEN');
    expect(seen).toEqual([]);
  });
});

describe('connection registry', () => {
  test('closeAll closes every connection exactly once, even when called twice', async () => {
    const closes: string[] = [];
    const registry = createConnectionRegistry(async (id) => ({
      id,
      settings: { cluster: false, namespace: 'default', address: 'x' },
      executor: createOperationExecutor([
        installOperation(workflowOperations.count, async () => ({
          count: '0',
          groups: [],
          observation: {},
        })),
      ]),
      close: async () => void closes.push(id),
    }));
    await registry.get('a');
    await registry.get('b');
    await registry.get('a');
    await registry.closeAll();
    await registry.closeAll();
    expect(closes.sort()).toEqual(['a', 'b']);
    expect(await registry.get('c')).toBeUndefined();
  });

  test('builds each connection once and does not remember an unknown id or a failed build', async () => {
    const factory = vi.fn(async (id: string) =>
      id === 'known' ? connectionWith(countingExecutor().executor) : undefined,
    );
    const registry = createConnectionRegistry(factory);
    await registry.get('known');
    await registry.get('known');
    await registry.get('nope');
    await registry.get('nope');
    expect(factory.mock.calls.map(([id]) => id)).toEqual([
      'known',
      'nope',
      'nope',
    ]);
  });

  test('the application registers closeAll on the shutdown event', () => {
    const listeners = new Map<string, () => unknown>();
    const close = vi.fn(async () => {});
    registerShutdown(
      { on: (event, listener) => void listeners.set(event, listener) },
      close,
    );
    expect([...listeners.keys()]).toEqual(['sveltekit:shutdown']);
    listeners.get('sveltekit:shutdown')?.();
    expect(close).toHaveBeenCalledOnce();
  });

  test('a connection that fails to close during shutdown is reported, never an unhandled rejection', async () => {
    const listeners = new Map<string, () => unknown>();
    const reported: unknown[] = [];
    registerShutdown(
      { on: (event, listener) => void listeners.set(event, listener) },
      async () => {
        throw new Error('the Temporal client would not close');
      },
      (failure) => reported.push(failure),
    );
    await listeners.get('sveltekit:shutdown')?.();
    expect(reported).toHaveLength(1);
    expect(String(reported[0])).toMatch(/would not close/);
  });
});

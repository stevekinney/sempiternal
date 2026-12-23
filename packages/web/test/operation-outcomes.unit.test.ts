import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthorizationCheck } from '../src/server/authorization.js';
import { createOperationExecutor } from '../src/server/execute.js';
import { createWorkflowOperations } from '../src/server/workflow.js';

const scope = { connectionId: 'connection-1', authorizationKey: 'session-1' };
const execution = {
  kind: 'workflow-execution' as const,
  connectionId: scope.connectionId,
  namespace: 'default',
  workflowId: 'workflow-1',
  runId: '01a2a39d-f206-7664-ab82-45c46df81a1b',
};

/**
 * Run one command against a service that accepts it, and interfere either while
 * the RPC answers or at the authorization the executor repeats afterwards.
 */
async function cancellation(interfere: {
  answering?: () => void;
  reauthorizing?: (check: AuthorizationCheck) => 'allowed' | 'forbidden';
  signal?: AbortSignal;
}) {
  let sent = 0;
  let authorizations = 0;
  const executor = createOperationExecutor(
    createWorkflowOperations(
      {
        workflowService: {
          async requestCancelWorkflowExecution() {
            sent++;
            interfere.answering?.();
            return {};
          },
        } as never,
        connection: {
          withDeadline: (_: unknown, call: () => unknown) => call(),
          withAbortSignal: (_: unknown, call: () => unknown) => call(),
        } as never,
      },
      { identity: 'test' },
    ),
  );
  const envelope = await executor.execute(
    'workflow.request-cancellation',
    { execution, requestId: 'request-1' },
    scope,
    {
      principal: 'host-1',
      scope,
      authorize: (check) =>
        ++authorizations === 1
          ? 'allowed'
          : (interfere.reauthorizing?.(check) ?? 'allowed'),
    },
    { signal: interfere.signal },
  );
  assert.equal(sent, 1);
  return envelope;
}

test('nothing that follows an accepted command reports that it was not sent', async (t) => {
  const aborted = (reason?: unknown) => {
    const controller = new AbortController();
    return {
      signal: controller.signal,
      abort: () => controller.abort(reason),
    };
  };
  const unknown = async (
    name: string,
    interfere: Parameters<typeof cancellation>[0],
  ) =>
    t.test(name, async () => {
      const envelope = await cancellation(interfere);
      assert.ok(!envelope.ok);
      assert.equal(envelope.error.code, 'UNKNOWN_OUTCOME');
      assert.equal(envelope.error.outcome, 'unknown');
      assert.equal(envelope.error.retry, 'reconcile-first');
      assert.equal(envelope.error.grpcCode, undefined);
    });

  for (const [name, reason] of [
    ['abort', undefined],
    ['abort whose reason has a numeric code', { code: 5 }],
  ] as const) {
    const later = aborted(reason);
    await unknown(`${name} while reauthorizing`, {
      signal: later.signal,
      reauthorizing: () => (later.abort(), 'allowed'),
    });
    const during = aborted(reason);
    await unknown(`${name} raised while the RPC answers`, {
      signal: during.signal,
      answering() {
        during.abort();
        during.signal.throwIfAborted();
      },
    });
  }

  await unknown('access withdrawn', { reauthorizing: () => 'forbidden' });
  await unknown('the host authorization timing out', {
    reauthorizing() {
      throw new DOMException('timed out', 'TimeoutError');
    },
  });

  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  await unknown('the operation deadline elapsing while reauthorizing', {
    reauthorizing() {
      deadline.abort(new DOMException('elapsed', 'TimeoutError'));
      return 'allowed';
    },
  });
});

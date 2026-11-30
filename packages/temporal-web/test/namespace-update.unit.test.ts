import assert from 'node:assert/strict';
import test from 'node:test';
import { namespaceOperations } from '../src/operations/administration.js';
import { createAdministrationOperations } from '../src/server/administration.js';

const base = { namespace: 'default', description: 'Orders' };
const context = {
  scope: { connectionId: 'local' },
  principal: 'operator',
  authorize: async () => 'allowed',
} as never;

function update() {
  const sent: Record<string, unknown>[] = [];
  const operations = createAdministrationOperations(
    {
      connection: {
        withDeadline: (_: number, call: () => unknown) => call(),
        withAbortSignal: (_: AbortSignal, call: () => unknown) => call(),
      },
      workflowService: {
        updateNamespace: async (request: Record<string, unknown>) => {
          sent.push(request);
          return {};
        },
      },
    } as never,
    { identity: 'operator@host' },
  );
  const operation = operations.find(
    (entry) => entry.descriptor.id === 'namespace.update',
  );
  assert.ok(operation);
  return { sent, operation };
}

test('a namespace update may carry a retention duration, and a missing one stays optional', () => {
  const parse = (input: Record<string, unknown>) =>
    namespaceOperations.update.input.safeParse({ ...base, ...input });
  assert.equal(parse({}).success, true);
  assert.equal(
    parse({ retention: { seconds: '259200', nanos: 0 } }).success,
    true,
  );
  assert.equal(parse({ retention: '3 days' }).success, false);
  assert.equal(
    parse({ retention: { seconds: '-1', nanos: 0 } }).success,
    false,
  );
});

test('a retention duration is sent as the namespace config workflowExecutionRetentionTtl and not as update info', async () => {
  const { sent, operation } = update();
  const result = await operation.invoke(
    { ...base, retention: { seconds: '259200', nanos: 0 } },
    context,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  const [request] = sent;
  const config = request?.config as {
    workflowExecutionRetentionTtl: {
      seconds: { toString(): string };
      nanos: number;
    };
  };
  assert.equal(
    config.workflowExecutionRetentionTtl.seconds.toString(),
    '259200',
  );
  assert.equal(config.workflowExecutionRetentionTtl.nanos, 0);
  assert.equal('retention' in (request?.updateInfo as object), false);
  assert.equal(
    (request?.updateInfo as { description: string }).description,
    'Orders',
  );
});

test('an update without a retention sends no config at all', async () => {
  const { sent, operation } = update();
  const result = await operation.invoke(base, context);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(sent[0]?.config, undefined);
});

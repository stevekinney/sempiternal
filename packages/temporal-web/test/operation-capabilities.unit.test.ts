import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, Connection } from '@temporalio/client';
import { operationCapabilitiesOperation } from '../src/discovery.js';
import { createTemporalOperator } from '../src/server/operator.js';
import type { RequestContext } from '../src/server/authorization.js';

test('capability discovery authorizes exact inputs and never dispatches the proposed call', async () => {
  const connection = Connection.lazy({
    address: '127.0.0.1:1',
    interceptors: [],
  });
  try {
    const { executor } = createTemporalOperator(new Client({ connection }), {
      identity: 'capability-test',
      execution: { planOnly: ['schedule.delete'] },
    });
    const scope = { connectionId: 'local', authorizationKey: 'session' };
    const checked: string[] = [];
    const request: RequestContext = {
      scope,
      principal: 'operator',
      authorize: ({ operation, input }) =>
        operation.id === 'advanced.system-info' ||
        (operation.id === 'schedule.delete' &&
          typeof input === 'object' &&
          input !== null &&
          'scheduleId' in input &&
          input.scheduleId === 'restricted')
          ? 'forbidden'
          : 'allowed',
      capability(operation) {
        checked.push(operation);
        return operation === 'schedule.delete'
          ? {
              state: 'disabled',
              reason: 'This cluster disabled operation testing.',
            }
          : { state: 'supported', maturity: 'stable' };
      },
    };
    const checks = [
      {
        operation: 'schedule.delete',
        input: { namespace: 'default', scheduleId: 'orders' },
      },
      {
        operation: 'schedule.delete',
        input: { namespace: 'default', scheduleId: 'restricted' },
      },
      {
        operation: 'schedule.delete',
        input: { namespace: 'other', scheduleId: 'orders' },
      },
      { operation: 'schedule.delete', input: { namespace: 'default' } },
      { operation: 'worker-fleet.apply', input: {} },
      { operation: 'unknown.call', input: {} },
    ];
    const result = await executor.execute(
      operationCapabilitiesOperation.descriptor.id,
      { namespace: 'default', checks },
      scope,
      request,
    );
    assert.equal(result.ok, true, JSON.stringify(result));
    const report = operationCapabilitiesOperation.output.parse(result.data);
    assert.deepEqual(
      report.checks.map(
        ({ installation, authorization, capability, dispatch }) => [
          installation,
          authorization,
          capability?.state,
          dispatch,
        ],
      ),
      [
        ['installed', 'allowed', 'disabled', 'review-plan-required'],
        ['installed', 'forbidden', undefined, undefined],
        ['installed', 'forbidden', undefined, undefined],
        ['installed', 'invalid-input', undefined, undefined],
        ['host-configuration-required', 'not-applicable', undefined, undefined],
        ['unknown-operation', 'not-applicable', undefined, undefined],
      ],
    );
    assert.deepEqual(checked, ['connection.capabilities', 'schedule.delete']);
  } finally {
    await connection.close();
  }
});

test('replay export needs the host to supply replay metadata, and says so instead of failing when called', async () => {
  const connection = Connection.lazy({
    address: '127.0.0.1:1',
    interceptors: [],
  });
  try {
    const scope = { connectionId: 'local', authorizationKey: 'session' };
    const request: RequestContext = {
      scope,
      principal: 'operator',
      authorize: () => 'allowed',
      capability: () => ({ state: 'supported', maturity: 'stable' }),
    };
    const execution = {
      kind: 'workflow-execution' as const,
      connectionId: 'local',
      namespace: 'default',
      workflowId: 'order-1',
      runId: 'c0ffee00-0000-4000-8000-c0ffee000001',
    };
    const installation = async (
      options: Parameters<typeof createTemporalOperator>[1],
    ) => {
      const { executor } = createTemporalOperator(
        new Client({ connection }),
        options,
      );
      const result = await executor.execute(
        operationCapabilitiesOperation.descriptor.id,
        {
          namespace: 'default',
          checks: [{ operation: 'history.export', input: { execution } }],
        },
        scope,
        request,
      );
      assert.equal(result.ok, true, JSON.stringify(result));
      return operationCapabilitiesOperation.output.parse(result.data).checks[0]
        ?.installation;
    };
    assert.equal(
      await installation({ identity: 'no-replay-metadata' }),
      'host-configuration-required',
    );
    assert.equal(
      await installation({
        identity: 'replay-metadata',
        historyExportMetadata: () => undefined,
      }),
      'installed',
    );
  } finally {
    await connection.close();
  }
});

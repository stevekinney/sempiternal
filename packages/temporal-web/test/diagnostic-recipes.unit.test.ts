import assert from 'node:assert/strict';
import test from 'node:test';
import { operatorRecipes, TemporalOperationError } from '../src/index.js';
import { createFakeTransport } from '../src/testing.js';

const context = { connectionId: 'diagnostics', authorizationKey: 'fixture' };
const execution = {
  kind: 'workflow-execution',
  namespace: 'default',
  connectionId: context.connectionId,
  workflowId: 'workflow',
  runId: '70ba7094-f9b5-4081-b663-79b51ca28c7d',
} as const;

test('Start-to-Close needs a linked Activity start', async () => {
  const transport = createFakeTransport(context, () => ({
    source: 'history',
    execution,
    entries: [
      {
        eventId: '1',
        type: 'workflow-execution-started',
        eventType: 1,
        metadata: {},
        attributes: {},
      },
      {
        eventId: '2',
        type: 'activity-task-scheduled',
        eventType: 10,
        metadata: {},
        attributes: { activityId: 'activity' },
      },
      {
        eventId: '3',
        type: 'activity-task-started',
        eventType: 11,
        metadata: {},
        attributes: { scheduledEventId: '1' },
      },
      {
        eventId: '4',
        type: 'activity-task-timed-out',
        eventType: 14,
        metadata: {},
        attributes: {
          scheduledEventId: '2',
          startedEventId: '3',
          failure: { timeoutFailureInfo: { timeoutType: 1 } },
        },
      },
    ],
  }));
  assert.deepEqual(
    await operatorRecipes.diagnoseActivityTimeout(transport, {
      execution,
      activityId: 'activity',
    }),
    {
      execution,
      activityId: 'activity',
      assessment: 'insufficient-evidence',
      scheduledEventId: '2',
      timeoutEventId: '4',
    },
  );
});

test('a pending retry does not invent more failed events or change Workflow status', async () => {
  const transport = createFakeTransport(context, () => ({
    execution,
    summary: 'Recorded a task failure',
    workflow: { status: 'running', statusCode: 1, observedAt: 0 },
    history: { state: 'complete', eventCount: 6, pages: 1, observedAt: 0 },
    events: [{ eventId: '4', type: 'workflow-task-failed' }],
    blocking: {
      state: 'observed-pending-work',
      work: [
        {
          kind: 'workflow-task',
          state: 'scheduled',
          source: 'describe',
          attempt: 3,
        },
      ],
    },
    taskQueue: { state: 'unavailable', code: 'FORBIDDEN' },
  }));
  assert.deepEqual(
    await operatorRecipes.diagnoseRepeatedWorkflowTaskFailures(
      transport,
      execution,
    ),
    {
      execution,
      workflowStatus: 'running',
      assessment: 'running-with-failure-and-retries',
      failureEventIds: ['4'],
      pendingAttempt: 3,
    },
  );
});

test('permission failures are not reported as disabled or unsupported Workflow Rules', async () => {
  const forbidden = new TemporalOperationError({
    operationId: 'workflow-rule.list',
    code: 'FORBIDDEN',
    message: 'Scope denied',
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });
  const transport = createFakeTransport(context, ({ operation }) => {
    if (operation === 'workflow-rule.list') throw forbidden;
    return {
      serverVersion: 'fixture',
      capabilities: { state: 'unreported' },
      observation: {},
    };
  });
  await assert.rejects(
    operatorRecipes.explainWorkflowRuleAvailability(transport, {
      namespace: 'default',
    }),
    (error) => error === forbidden,
  );
});

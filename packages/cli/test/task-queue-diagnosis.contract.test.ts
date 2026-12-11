import assert from 'node:assert/strict';
import test from 'node:test';
import { readOperatorInput } from '../src/operator-input.js';
import { taskQueueDiagnosisOperation } from 'sempiternal-web';

test('queue flags use the current profile and validate the sampling interval', async () => {
  const scope = { connectionId: 'development', authorizationKey: 'test' };
  const flags = {
    'task-queue': 'orders',
    'task-type': 'activity',
    'sample-interval-ms': '6000',
  };
  const input = await readOperatorInput(
    'task-queue.diagnose',
    flags,
    scope,
    'payments',
  );
  assert.deepEqual(taskQueueDiagnosisOperation.input.parse(input), {
    queue: {
      kind: 'task-queue',
      connectionId: 'development',
      namespace: 'payments',
      taskQueue: 'orders',
    },
    taskType: 'activity',
    sampleIntervalMs: 6000,
  });
  await assert.rejects(
    readOperatorInput(
      'task-queue.diagnose',
      { ...flags, input: '{}' },
      scope,
      'payments',
    ),
    /or provide JSON input/,
  );
  const invalid = await readOperatorInput(
    'task-queue.diagnose',
    { ...flags, 'sample-interval-ms': 'later' },
    scope,
    'payments',
  );
  assert.equal(
    taskQueueDiagnosisOperation.input.safeParse(invalid).success,
    false,
  );
});

test('incident capture maps the queue diagnosis shortcut to its typed input', async () => {
  const input = await readOperatorInput(
    'incident.capture',
    {
      'workflow-id': 'order-42',
      'run-id': '936ff03b-fb45-4d0c-b3c8-97266db720c1',
      'include-queue-diagnosis': true,
    },
    { connectionId: 'local', authorizationKey: 'test' },
    'default',
  );
  assert.deepEqual(input, {
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'default',
      workflowId: 'order-42',
      runId: '936ff03b-fb45-4d0c-b3c8-97266db720c1',
    },
    includeReplayHistory: undefined,
    includeQueueDiagnosis: true,
  });
});

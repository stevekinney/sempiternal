import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createNativeSemanticProducer,
  nativeSemanticActivityIdentity,
  type NativeSemanticObservation,
  type SemanticEvent,
} from '../src/server/index.js';

const context = {
  activityId: 'operation-1',
  activityType: 'report',
  attempt: 1,
  namespace: 'fixture',
  scheduledTimestampMs: 1_767_225_600_000,
  workflowExecution: {
    workflowId: 'visitor-flow',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
};
const identity = nativeSemanticActivityIdentity('local', context)!;
const base = { identity, observationId: 'fixture-observation' };
const tool = {
  ...base,
  kind: 'tool',
  observation: { name: 'report', outcome: 'succeeded' },
} as const satisfies NativeSemanticObservation;

test('native capture is disabled without explicit configuration', () => {
  assert.equal(createNativeSemanticProducer().observe(tool), 'disabled');
});

test('captures four observation kinds and excludes application content', () => {
  const events: SemanticEvent[] = [];
  const observations = [
    {
      ...base,
      kind: 'model',
      observation: {
        provider: 'fixture',
        model: 'fixture-model',
        outcome: 'succeeded',
        outputTokens: 3,
        prompt: 'fixture-sensitive',
      },
    },
    {
      ...tool,
      observation: { ...tool.observation, arguments: 'fixture-sensitive' },
    },
    {
      ...base,
      kind: 'approval',
      observation: {
        approvalId: 'approval-1',
        decision: 'approved',
        explanation: 'fixture-sensitive',
      },
    },
    {
      ...base,
      kind: 'artifact',
      observation: {
        artifactId: 'artifact-1',
        byteLength: 42,
        contents: 'fixture-sensitive',
      },
    },
  ] as const;
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      events.push(event);
      return true;
    },
  });
  for (const observation of observations) {
    assert.equal(producer.observe(observation), 'captured');
  }
  assert.deepEqual(
    events.map((event) => event.kind),
    ['model', 'tool', 'approval', 'artifact'],
  );
  assert.ok(
    events.every(
      (event) =>
        event.identity.execution?.reference.runId ===
        context.workflowExecution.runId,
    ),
  );
  assert.equal(new Set(events.map((event) => event.eventId)).size, 4);
  assert.deepEqual(
    events.map((event) => event.sequence),
    [1, 2, 3, 4],
  );
  assert.ok(!JSON.stringify(events).includes('fixture-sensitive'));
});

test('captures a new Activity attempt and a Continue-As-New successor distinctly', () => {
  const retry = nativeSemanticActivityIdentity('local', {
    ...context,
    attempt: 2,
  });
  const successor = nativeSemanticActivityIdentity('local', {
    ...context,
    workflowExecution: {
      ...context.workflowExecution,
      runId: '01a25560-21bf-74f5-a0e1-1c75c7cacd80',
    },
  });
  assert.equal(identity.operation?.id, retry?.operation?.id);
  assert.notEqual(identity.attempt?.id, retry?.attempt?.id);
  assert.notEqual(identity.operation?.id, successor?.operation?.id);
  assert.notEqual(
    identity.execution.reference.runId,
    successor?.execution.reference.runId,
  );
  assert.equal(
    nativeSemanticActivityIdentity('local', {
      activityId: 'standalone',
      activityType: 'report',
      attempt: 1,
      namespace: 'fixture',
      scheduledTimestampMs: context.scheduledTimestampMs,
    }),
    undefined,
  );
});

test('reports sink refusal and restores capture without reusing a sequence', () => {
  const events: SemanticEvent[] = [];
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      if (event.sequence === 1) throw new Error('sink unavailable');
      if (event.sequence === 2) return false;
      events.push(event);
      return true;
    },
  });
  assert.equal(producer.observe({ ...tool, observationId: '' }), 'invalid');
  assert.equal(producer.observe(tool), 'dropped');
  assert.equal(producer.observe(tool), 'dropped');
  assert.equal(producer.observe({ ...tool, phase: 'provisional' }), 'captured');
  assert.deepEqual(
    events.map(({ phase, sequence }) => ({ phase, sequence })),
    [{ phase: 'provisional', sequence: 3 }],
  );
});

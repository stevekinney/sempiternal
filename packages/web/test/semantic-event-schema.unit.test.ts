import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SemanticEventSchema } from '@lostgradient/backchannel/semantic-events';

const execution = {
  kind: 'execution',
  engine: 'temporal',
  reference: {
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'fixture',
    workflowId: 'workflow-1',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
};
const attempt = { kind: 'attempt', scope: 'local', id: 'try-1', execution };
const base = {
  version: 1,
  eventId: 'stream-1:1',
  streamId: 'stream-1',
  observationId: 'observation-1',
  sequence: 1,
  observedAt: '2026-01-01T00:00:00.000Z',
  phase: 'committed',
  identity: { execution, attempt },
};
const model = {
  ...base,
  kind: 'model',
  observation: {
    provider: 'fixture',
    model: 'fixture-model',
    outcome: 'succeeded',
    inputTokens: 0,
    outputTokens: 3,
  },
};

const accepted = {
  model,
  tool: {
    ...base,
    kind: 'tool',
    observation: { name: 'lookup', outcome: 'paused' },
  },
  approval: {
    ...base,
    kind: 'approval',
    observation: { approvalId: 'approve-1', decision: 'revoked' },
  },
  artifact: {
    ...base,
    kind: 'artifact',
    observation: {
      artifactId: 'artifact-1',
      mediaType: 'text/plain',
      byteLength: 0,
    },
  },
  'agent Run only': {
    ...model,
    identity: { run: { kind: 'agent-run', scope: 'fixture', id: 'run-1' } },
  },
  'exact Workflow execution only': { ...model, identity: { execution } },
};

const rejected = {
  'missing identity': { ...model, identity: undefined },
  'empty identity': { ...model, identity: {} },
  'session without Run or execution': {
    ...model,
    identity: {
      session: { kind: 'session', scope: 'fixture', id: 'session-1' },
    },
  },
  'attempt without execution': { ...model, identity: { attempt } },
  'attempt for a different execution': {
    ...model,
    identity: {
      ...base.identity,
      attempt: {
        ...attempt,
        execution: {
          ...execution,
          reference: { ...execution.reference, namespace: 'other' },
        },
      },
    },
  },
  'unknown version': { ...model, version: 2 },
  'missing version': { ...model, version: undefined },
  'unknown kind': { ...model, kind: 'other' },
  'unknown envelope field': { ...model, extra: true },
  'unknown observation field': {
    ...model,
    observation: { ...model.observation, prompt: 'fixture' },
  },
  'unknown identity field': {
    ...model,
    identity: { ...base.identity, extra: true },
  },
  'unknown reference field': {
    ...model,
    identity: {
      execution: {
        ...execution,
        reference: { ...execution.reference, extra: true },
      },
    },
  },
};

test('preserves the historical v1 acceptance matrix and wire envelopes', () => {
  for (const [name, event] of Object.entries(accepted)) {
    const wire = JSON.stringify(event);
    assert.deepEqual(
      JSON.parse(JSON.stringify(SemanticEventSchema.parse(JSON.parse(wire)))),
      JSON.parse(wire),
      name,
    );
  }
  for (const [name, event] of Object.entries(rejected)) {
    assert.equal(
      SemanticEventSchema.safeParse(JSON.parse(JSON.stringify(event))).success,
      false,
      name,
    );
  }
});

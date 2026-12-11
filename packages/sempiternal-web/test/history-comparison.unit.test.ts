import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareIncidentHistories } from '../src/history-comparison.js';
import { incidentCaptureOperation } from '../src/incident.js';
import type { IncidentArtifact } from '../src/incident.js';

function artifact(
  runId: string,
  value: string,
  { replay = true, failed = false } = {},
): IncidentArtifact {
  const execution = {
    kind: 'workflow-execution',
    connectionId: 'cluster',
    namespace: 'default',
    workflowId: `workflow-${runId}`,
    runId,
  };
  const timeline = [
    { eventId: '1', eventType: 1 },
    { eventId: '2', eventType: failed ? 3 : 2 },
  ];
  const unavailable = { state: 'unavailable', code: 'UNSUPPORTED' };
  return incidentCaptureOperation.output.parse({
    version: 1,
    capturedAt: 1,
    execution,
    workflow: {
      status: failed ? 'failed' : 'completed',
      statusCode: failed ? 3 : 2,
    },
    history: {
      state: 'captured',
      data: {
        version: 1,
        execution,
        mode: 'redacted-diagnostic',
        replayable: false,
        source: 'history',
        manifest: {
          strategy: 'allowlisted-event-metadata',
          retainedEventFields: ['eventId', 'eventType', 'eventTime'],
        },
        timeline,
      },
    },
    taskQueue: unavailable,
    workers: unavailable,
    ...(replay && {
      replayHistory: {
        state: 'captured',
        data: {
          version: 1,
          mode: 'encoded',
          execution,
          metadata: {
            workflowBundle: 'bundle',
            dataConverter: 'codec',
            sdkVersion: 'sdk',
          },
          history: {
            events: [
              {
                ...timeline[0],
                eventTime: { seconds: value === 'first' ? '1' : '2' },
                workflowExecutionStartedEventAttributes: {
                  workflowId: execution.workflowId,
                  originalExecutionRunId: runId,
                  identity: `worker-${runId}`,
                },
              },
              failed
                ? {
                    ...timeline[1],
                    workflowExecutionFailedEventAttributes: {
                      failure: { message: 'fixture' },
                    },
                  }
                : {
                    ...timeline[1],
                    workflowExecutionCompletedEventAttributes: {
                      result: { payloads: [{ data: btoa(value) }] },
                    },
                  },
            ],
          },
        },
      },
    }),
  });
}

const first = '029923c1-0502-437e-9183-14c49b5349d4';
const second = '182dfb58-9877-403d-a048-0d278c111ff9';

test('compares encoded attributes only when both captures include replay History', () => {
  const left = artifact(first, 'first');
  const right = artifact(second, 'secret-second-result');
  const encoded = compareIncidentHistories({ left, right });
  assert.equal(encoded.status, 'different');
  assert.equal(encoded.mode, 'encoded');
  assert.deepEqual(encoded.firstDivergence, {
    reason: 'event-details',
    left: { eventId: '2', eventType: 2 },
    right: { eventId: '2', eventType: 2 },
    changedFields: ['result'],
  });
  assert.equal(encoded.left.runId, first);
  assert.equal(encoded.right.runId, second);
  assert.ok(!JSON.stringify(encoded).includes(btoa('secret-second-result')));
  assert.equal(
    compareIncidentHistories({
      left,
      right: artifact(second, 'secret-second-result', { replay: false }),
    }).status,
    'match',
  );
  assert.equal(
    compareIncidentHistories({ left, right: artifact(second, 'first') }).status,
    'match',
  );
});

test('reports a timeline type mismatch, an unmatched event, and unavailable History', () => {
  const left = artifact(first, 'first', { replay: false });
  const right = artifact(second, 'second', { failed: true });
  const types = compareIncidentHistories({ left, right });
  assert.equal(types.status, 'different');
  assert.equal(types.mode, 'timeline');
  assert.deepEqual(types.firstDivergence, {
    reason: 'event-type',
    left: { eventId: '2', eventType: 2 },
    right: { eventId: '2', eventType: 3 },
  });

  assert.equal(left.history.state, 'captured');
  left.history.data.timeline.pop();
  const unmatched = compareIncidentHistories({ left, right });
  assert.equal(unmatched.status, 'different');
  assert.deepEqual(unmatched.firstDivergence, {
    reason: 'unmatched-event',
    left: null,
    right: { eventId: '2', eventType: 3 },
  });
  const unavailable = compareIncidentHistories({
    left: { ...left, history: { state: 'unavailable', code: 'FORBIDDEN' } },
    right,
  });
  assert.equal(unavailable.status, 'unavailable');
  assert.deepEqual(unavailable.missingHistory, ['left']);
});

test('rejects a foreign attachment or a History with a gap', () => {
  const left = artifact(first, 'first');
  const right = artifact(second, 'second');
  assert.equal(right.replayHistory?.state, 'captured');
  right.replayHistory.data.execution = left.execution;
  assert.throws(
    () => compareIncidentHistories({ left, right }),
    /does not match/,
  );
  assert.equal(left.history.state, 'captured');
  left.history.data.timeline[0]!.eventId = '3';
  assert.throws(
    () => compareIncidentHistories({ left, right }),
    /consecutive events/,
  );
});

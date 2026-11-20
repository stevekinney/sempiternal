import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendHistory,
  bytesToBase64,
  emptyHistory,
  exportEncodedHistory,
  observedFailures,
  observedTaskIssues,
  recordedAttribution,
  recordedRunLineage,
  suggestWorkflowReads,
} from '../src/index.js';
import type {
  HistoryEvent,
  HistoryPage,
  WorkflowExecution,
} from '../src/index.js';

const execution: WorkflowExecution = {
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'owned',
  workflowId: 'job',
  runId: 'e1bcc854-45d0-4314-8d0c-91b844afbdcb',
};
const event = (
  eventId: string,
  observation: HistoryEvent['observation'] = {},
): HistoryEvent => ({ eventId, observation });
const page = (...entries: HistoryEvent[]): HistoryPage => ({
  execution,
  source: 'history',
  entries,
});
const metadata = {
  sdkVersion: 'fixture',
  workflowBundle: 'bundle',
  dataConverter: 'bytes',
};

test('workflow read suggestions preserve exact receipt evidence and use only fresh cursors', () => {
  const settings = { execution, now: 200, maxAgeMs: 50 };
  const other = { ...execution, runId: '4583216c-4233-476d-a2e6-c7e9391cab5d' };
  assert.deepEqual(
    suggestWorkflowReads({
      ...settings,
      describe: { execution: other, receivedAt: 200 },
      history: emptyHistory(other),
    }),
    [
      {
        operationId: 'workflow.describe',
        input: { selector: execution },
        reason: 'missing',
      },
      { operationId: 'history.page', input: { execution }, reason: 'missing' },
    ],
  );
  const complete = appendHistory(
    emptyHistory(execution),
    page(event('1')),
    10,
    180,
  );
  const describe = { execution, receivedAt: 180 };
  assert.deepEqual(
    suggestWorkflowReads({ ...settings, describe, history: complete }),
    [],
  );
  assert.deepEqual(
    suggestWorkflowReads({
      ...settings,
      describe: { ...describe, receivedAt: 149 },
      history: { ...complete, receiptTime: 149, cursor: 'AA==' },
    }),
    [
      {
        operationId: 'workflow.describe',
        input: { selector: execution },
        reason: 'stale',
        evidence: { origin: 'describe', execution, receivedAt: 149 },
      },
      {
        operationId: 'history.page',
        input: { execution },
        reason: 'stale',
        evidence: { origin: 'history', execution, receivedAt: 149 },
      },
    ],
  );
  const continuation = { ...complete, cursor: 'AA==' };
  assert.deepEqual(
    suggestWorkflowReads({ ...settings, describe, history: continuation }),
    [
      {
        operationId: 'history.page',
        input: { execution, cursor: 'AA==' },
        reason: 'incomplete',
        evidence: { origin: 'history', execution, receivedAt: 180 },
      },
    ],
  );
  const gap = appendHistory(
    complete,
    { ...page(event('3')), cursor: 'AA==' },
    10,
    195,
  );
  assert.deepEqual(
    suggestWorkflowReads({ ...settings, describe, history: gap }),
    [
      {
        operationId: 'history.page',
        input: { execution },
        reason: 'gap',
        evidence: { origin: 'history', execution, receivedAt: 195 },
      },
    ],
  );
  const truncated = appendHistory(
    complete,
    { ...page(event('2')), cursor: 'AA==' },
    1,
    195,
  );
  assert.equal(
    suggestWorkflowReads({ ...settings, describe, history: truncated })[0]
      ?.reason,
    'truncated',
  );
});

test('ordered history merges duplicates, retains missing predecessors, and makes gaps visible', () => {
  const first = appendHistory(
    emptyHistory(execution),
    page(
      event('1'),
      event('3', {
        activityTaskFailedEventAttributes: {
          scheduledEventId: '2',
          failure: {
            message: 'recorded',
            cause: { timeoutFailureInfo: { timeoutType: 1 } },
          },
        },
      }),
    ),
    4,
    100,
  );
  assert.deepEqual(first.gaps, [{ from: '2', through: '2' }]);
  assert.deepEqual(first.predecessors.get('3'), ['2']);
  assert.equal(first.byId.get('2'), undefined);
  assert.equal(observedFailures(first)[0]?.chain.length, 2);
  assert.throws(() => exportEncodedHistory(first, metadata), /gap-free/);
  const repaired = appendHistory(first, page(event('2'), event('3')), 4, 200);
  assert.deepEqual(repaired.gaps, []);
  assert.deepEqual(
    repaired.events.map((event) => event.eventId),
    ['1', '2', '3'],
  );
  assert.equal(observedFailures(repaired)[0]?.evidence.receivedAt, 200);
  const bounded = appendHistory(repaired, page(event('4'), event('5')), 3);
  assert.equal(bounded.truncated, true);
  assert.deepEqual(
    bounded.events.map((event) => event.eventId),
    ['3', '4', '5'],
  );
});

test('history retains bounded gap evidence when the neighboring events are discarded', () => {
  const first = appendHistory(
    emptyHistory(execution),
    page(event('1'), event('3'), event('6')),
    1,
  );
  assert.deepEqual(
    first.events.map(({ eventId }) => eventId),
    ['6'],
  );
  assert.equal(first.truncated, true);
  assert.deepEqual(first.gaps, [{ from: '2', through: '2' }]);
  const next = appendHistory(first, page(event('6'), event('7')), 1);
  assert.deepEqual(next.gaps, first.gaps);
  assert.deepEqual(
    next.events.map(({ eventId }) => eventId),
    ['7'],
  );
});

test('run lineage uses observed event IDs and never supplies links missing from a partial page', () => {
  const predecessor = 'cead827e-91e0-4623-86c0-b26dbf02d3f0';
  const successor = '4583216c-4233-476d-a2e6-c7e9391cab5d';
  const start = event('1', {
    workflowExecutionStartedEventAttributes: {
      firstExecutionRunId: predecessor,
      continuedExecutionRunId: predecessor,
      originalExecutionRunId: execution.runId,
      initiator: 99,
    },
  });
  const close = event('2', {
    workflowExecutionCompletedEventAttributes: { newExecutionRunId: successor },
  });
  const full = recordedRunLineage(
    appendHistory(emptyHistory(execution), page(start, close), 2),
  );
  assert.deepEqual(full.previous, {
    execution: { ...execution, runId: predecessor },
    eventId: '1',
  });
  assert.deepEqual(full.first, full.previous);
  assert.deepEqual(full.original, { execution, eventId: '1' });
  assert.deepEqual(full.next, {
    execution: { ...execution, runId: successor },
    eventId: '2',
  });
  assert.equal(full.initiator, 99);
  const partial = recordedRunLineage(
    appendHistory(emptyHistory(execution), page(close), 2),
  );
  assert.equal(partial.previous, undefined);
  assert.equal(partial.first, undefined);
  assert.deepEqual(partial.next, full.next);
  const untrusted = recordedRunLineage(
    appendHistory(
      emptyHistory(execution),
      page(
        event('2', {
          workflowExecutionFailedEventAttributes: {
            newExecutionRunId: 'malformed',
          },
        }),
      ),
      2,
    ),
  );
  assert.equal(untrusted.next, undefined);
});

test('a recorded client identity cannot stand in for an authenticated principal', () => {
  const input = event('1', {
    workflowExecutionStartedEventAttributes: { identity: 'caller-chosen' },
  });
  const first = recordedAttribution(input, execution, 20);
  assert.equal(first.principalAvailable, false);
  assert.equal(first.clientIdentity, 'caller-chosen');
  const second = recordedAttribution(
    {
      ...input,
      observation: {
        ...input.observation,
        principal: { type: 'jwt', name: 'subject' },
      },
    },
    execution,
    21,
  );
  assert.equal(second.principalAvailable, true);
  assert.deepEqual(second.principal, { type: 'jwt', name: 'subject' });
  assert.equal(second.clientIdentity, 'caller-chosen');
});

test('Task Issues preserve the server payload and interpret its keyword list', () => {
  const encode = (value: string) =>
    bytesToBase64(new TextEncoder().encode(value));
  const keywords = [
    'category=WorkflowTaskFailed',
    'cause=WorkflowTaskFailedCauseWorkflowWorkerUnhandledFailure',
    'future-key=future-value',
  ];
  const reported = {
    metadata: { encoding: encode('json/plain'), type: encode('KeywordList') },
    data: encode(JSON.stringify(keywords)),
  };
  const input = (payload: typeof reported) => ({
    searchAttributes: { indexedFields: { TemporalReportedProblems: payload } },
  });
  assert.deepEqual(observedTaskIssues(input(reported), execution, 21), {
    evidence: { origin: 'visibility', receivedAt: 21, execution },
    reported,
    keywords,
    category: 'WorkflowTaskFailed',
    cause: 'WorkflowTaskFailedCauseWorkflowWorkerUnhandledFailure',
  });
  const invalid = { ...reported, data: 'invalid!' };
  assert.equal(
    observedTaskIssues(input(invalid), execution, 21).reported,
    invalid,
  );
  assert.equal(observedTaskIssues({}, execution, 21).keywords, undefined);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendHistory,
  bytesToBase64,
  emptyHistory,
  exportEncodedHistory,
  historyEventSchema,
  observedFailures,
  observedTaskIssues,
  recordedAttribution,
  recordedRunLineage,
  suggestWorkflowReads,
} from '../src/index.js';
import {
  encodeHistoryEvent,
  inspectHistoryEvent,
} from '../src/history-events.js';
import { historyEventDefinitions } from '../src/history-event-definitions.js';
import type {
  HistoryEvent,
  HistoryPage,
  WireRecord,
  WorkflowExecution,
} from '../src/index.js';

const execution: WorkflowExecution = {
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'owned',
  workflowId: 'job',
  runId: 'e1bcc854-45d0-4314-8d0c-91b844afbdcb',
};
const event = (eventId: string, raw: WireRecord = {}): HistoryEvent =>
  inspectHistoryEvent({ eventId, ...raw });
const observed = (
  eventId: string,
  type: keyof typeof historyEventDefinitions,
  attributes: WireRecord = {},
) => {
  const [eventType, field] = historyEventDefinitions[type];
  return event(eventId, { eventType, [field]: attributes });
};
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

test('each pinned History type selects its single attribute shape and round-trips for replay', () => {
  for (const [type, [eventType, field]] of Object.entries(
    historyEventDefinitions,
  )) {
    const raw: WireRecord = {
      eventId: '1',
      eventType,
      eventTime: { seconds: '1762012012' },
      taskId: '9007199254740993',
      [field]: {},
    };
    const inspected = inspectHistoryEvent(raw);
    assert.equal(inspected.type, type);
    assert.deepEqual(inspected.attributes, {});
    assert.deepEqual(inspected.metadata, { taskId: '9007199254740993' });
    const index = appendHistory(emptyHistory(execution), page(inspected), 1);
    assert.deepEqual(exportEncodedHistory(index, metadata).history.events, [
      raw,
    ]);
  }
});

test('History rejects a missing, mismatched, or duplicate attribute slot', () => {
  const header = { eventId: '1', eventType: 1 };
  assert.throws(
    () => inspectHistoryEvent(header),
    /Invalid History attributes/,
  );
  assert.throws(
    () =>
      inspectHistoryEvent({
        ...header,
        activityTaskStartedEventAttributes: {},
      }),
    /Invalid History attributes/,
  );
  assert.throws(
    () =>
      inspectHistoryEvent({
        ...header,
        workflowExecutionStartedEventAttributes: {},
        activityTaskStartedEventAttributes: {},
      }),
    /Invalid History attributes/,
  );
  const started = inspectHistoryEvent({
    ...header,
    workflowExecutionStartedEventAttributes: { attempt: 2 },
  });
  assert.ok(started.type === 'workflow-execution-started');
  const attempt: number | undefined = started.attributes.attempt;
  assert.equal(attempt, 2);
  assert.equal(
    historyEventSchema.safeParse({ ...started, eventType: 2 }).success,
    false,
  );
  assert.equal(
    historyEventSchema.safeParse({ ...started, attributes: { attempt: '2' } })
      .success,
    false,
  );
  assert.equal(
    historyEventSchema.safeParse({
      ...started,
      attributes: { activityId: 'unrelated' },
    }).success,
    false,
  );
  assert.equal(
    historyEventSchema.safeParse({
      ...started,
      type: 'unknown',
      attributes: null,
    }).success,
    false,
  );
  assert.equal(
    historyEventSchema.safeParse({
      ...started,
      metadata: { timerStartedEventAttributes: {} },
    }).success,
    false,
  );
  const unknown = inspectHistoryEvent({
    eventId: '1',
    eventType: 16001,
    workerMayIgnore: true,
  });
  assert.deepEqual(unknown, {
    eventId: '1',
    eventType: 16001,
    eventTime: undefined,
    type: 'unknown',
    attributes: null,
    metadata: { workerMayIgnore: true },
  });
});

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
        eventType: 13,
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
  const repeated = structuredClone(first.byId.get('3')!);
  const repaired = appendHistory(first, page(event('2'), repeated), 4, 200);
  assert.equal(repaired.byId.get('3'), first.byId.get('3'));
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

test('an empty terminal History page clears the cursor and preserves recorded events', () => {
  const index = appendHistory(
    emptyHistory(execution),
    { ...page(event('1')), cursor: 'AA==' },
    2,
  );
  const complete = appendHistory(index, page(), 2);
  assert.equal(complete.cursor, undefined);
  assert.deepEqual(complete.events, index.events);
  assert.deepEqual(complete.gaps, []);
});

test('persisted termination replaces a transient Workflow Task tail on reads and long polls', () => {
  const persisted = [
    observed('1', 'workflow-execution-started'),
    observed('2', 'workflow-task-scheduled', { attempt: 1 }),
    observed('3', 'workflow-task-started', { scheduledEventId: '2' }),
    observed('4', 'workflow-task-failed', {
      scheduledEventId: '2',
      startedEventId: '3',
    }),
  ];
  const open = page(
    ...persisted,
    observed('5', 'workflow-task-scheduled', { attempt: 2 }),
    observed('6', 'workflow-task-started', { scheduledEventId: '5' }),
  );
  const termination = observed('5', 'workflow-execution-terminated');
  for (const longPoll of [false, true]) {
    const prior = appendHistory(
      emptyHistory(execution),
      { ...open, cursor: longPoll ? 'AA==' : undefined },
      10,
    );
    const closed = appendHistory(
      prior,
      longPoll ? page(termination) : page(...persisted, termination),
      10,
    );
    assert.deepEqual(
      closed.events.map((entry) => entry.eventType),
      [1, 5, 6, 9, 27],
    );
    assert.equal(closed.byId.has('6'), false);
    assert.equal(closed.predecessors.has('6'), false);
    assert.deepEqual(closed.gaps, []);
    assert.equal(closed.cursor, undefined);
    assert.equal(prior.byId.get('6')?.type, 'workflow-task-started');
  }
});

test('a changed nonterminal event invalidates the old tail and a terminal event bounds a sparse index', () => {
  const start = observed('1', 'workflow-execution-started');
  const oldSchedule = observed('2', 'workflow-task-scheduled', { attempt: 2 });
  const oldStart = observed('3', 'workflow-task-started', {
    scheduledEventId: '2',
  });
  const old = appendHistory(
    emptyHistory(execution),
    page(start, oldSchedule, oldStart),
    10,
  );
  const newSchedule = observed('2', 'workflow-task-scheduled', { attempt: 3 });
  const renewed = appendHistory(old, page(newSchedule), 10);
  assert.deepEqual(renewed.events, [start, newSchedule]);
  assert.deepEqual(renewed.gaps, []);

  const sparse = appendHistory(
    emptyHistory(execution),
    page(start, oldStart),
    10,
  );
  const terminal = observed('2', 'workflow-execution-terminated');
  const closed = appendHistory(sparse, page(terminal), 10);
  assert.deepEqual(closed.events, [start, terminal]);
  assert.deepEqual(closed.gaps, []);
});

test('History indexes local Update and Nexus predecessors from the recorded protocol fields', () => {
  const history = appendHistory(
    emptyHistory(execution),
    page(
      observed('5', 'workflow-task-scheduled'),
      observed('8', 'workflow-execution-update-accepted', {
        acceptedRequestSequencingEventId: '5',
      }),
      observed('9', 'workflow-execution-update-completed', {
        acceptedEventId: '8',
      }),
      observed('10', 'workflow-execution-update-admitted'),
      observed('11', 'workflow-execution-update-accepted', {
        acceptedRequestSequencingEventId: '10',
      }),
      observed('12', 'workflow-execution-update-rejected', {
        rejectedRequestSequencingEventId: '5',
      }),
      observed('13', 'nexus-operation-cancel-request-completed', {
        requestedEventId: '6',
        scheduledEventId: '5',
      }),
    ),
    20,
  );
  assert.deepEqual(history.predecessors.get('8'), ['5']);
  assert.deepEqual(history.predecessors.get('9'), ['8']);
  assert.deepEqual(history.predecessors.get('11'), ['10']);
  assert.deepEqual(history.predecessors.get('12'), ['5']);
  assert.deepEqual(history.predecessors.get('13'), ['6', '5']);
});

test('parent and external initiations remain in event attributes outside local predecessors', () => {
  const child = observed('1', 'workflow-execution-started', {
    parentInitiatedEventId: '24',
  });
  const cancel = observed('2', 'workflow-execution-cancel-requested', {
    externalInitiatedEventId: '24',
  });
  const index = appendHistory(emptyHistory(execution), page(child, cancel), 10);
  assert.equal(index.predecessors.get('1'), undefined);
  assert.equal(index.predecessors.get('2'), undefined);
  assert.deepEqual(index.byId.get('1')?.attributes, {
    parentInitiatedEventId: '24',
  });
  assert.deepEqual(index.byId.get('2')?.attributes, {
    externalInitiatedEventId: '24',
  });
});

test('run lineage uses observed event IDs and never supplies links missing from a partial page', () => {
  const predecessor = 'cead827e-91e0-4623-86c0-b26dbf02d3f0';
  const successor = '4583216c-4233-476d-a2e6-c7e9391cab5d';
  const start = event('1', {
    eventType: 1,
    workflowExecutionStartedEventAttributes: {
      firstExecutionRunId: predecessor,
      continuedExecutionRunId: predecessor,
      originalExecutionRunId: execution.runId,
      initiator: 99,
    },
  });
  const close = event('2', {
    eventType: 2,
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
          eventType: 3,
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
    eventType: 1,
    workflowExecutionStartedEventAttributes: { identity: 'caller-chosen' },
  });
  const first = recordedAttribution(input, execution, 20);
  assert.equal(first.principalAvailable, false);
  assert.equal(first.clientIdentity, 'caller-chosen');
  const second = recordedAttribution(
    {
      ...input,
      metadata: {
        ...input.metadata,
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

test('Workflow start history rejects conflicting inheritance while retaining replay slots', () => {
  const version = { deploymentName: 'deployment', buildId: 'build' };
  const attributes = { inheritedPinnedVersion: version };
  const wire = {
    eventId: '1',
    eventType: 1,
    workflowExecutionStartedEventAttributes: attributes,
  };
  const observed = inspectHistoryEvent(wire);
  assert.equal(observed.type, 'workflow-execution-started');
  assert.deepEqual(encodeHistoryEvent(observed), wire);
  assert.throws(
    () =>
      inspectHistoryEvent({
        ...wire,
        workflowExecutionStartedEventAttributes: {
          ...attributes,
          inheritedAutoUpgradeInfo: { sourceDeploymentVersion: version },
        },
      }),
    /mutually exclusive/,
  );
});

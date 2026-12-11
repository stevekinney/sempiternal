import { describe, expect, it } from 'vitest';
import type { HistoryEvent, WirePayload } from 'sempiternal-web';
import { answerOf } from '../../../src/pages/run-messages/lib/answer.js';
import {
  handlersOfDeclaration,
  handlersOfMetadata,
} from '../../../src/pages/run-messages/lib/handlers.js';
import {
  findRecorded,
  newestEventId,
} from '../../../src/pages/run-messages/lib/observe.js';
import {
  presenceOfExplanation,
  queueOf,
  workersOf,
} from '../../../src/pages/run-messages/lib/presence.js';
import {
  checksArguments,
  listsHandlers,
  sourceOf,
  type ApplicationReading,
  type MetadataState,
} from '../../../src/pages/run-messages/lib/source.js';
import type { DeclaredWorkflow } from '../../../src/pages/run-messages/operations.js';
import type { WorkflowDescription } from '../../../src/lib/run/operations.js';
import type { ExplainReading } from '../../../src/lib/run/run-state.js';

const text = (value: string) => Buffer.from(value).toString('base64');
const payload = (encoding: string, body: string): WirePayload => ({
  metadata: { encoding: text(encoding) },
  data: text(body),
});

const workflow = {
  namespace: 'default',
  taskQueues: ['orders'],
  workflowType: 'order',
  protocolVersion: '1',
  startSchema: {},
  messages: [
    {
      kind: 'signal',
      name: 'approve',
      description: 'A manager approves the order',
      inputSchema: {
        type: 'array',
        minItems: 1,
        items: [{ type: 'string', title: 'Approver' }],
      },
    },
    { kind: 'query', name: 'status', inputSchema: { type: 'object' } },
  ],
} as unknown as DeclaredWorkflow;

describe('handlers of a declaration', () => {
  it('lists each message with its kind, its description and a field for each argument', () => {
    const handlers = handlersOfDeclaration(workflow);
    expect(handlers.map((handler) => [handler.kind, handler.name])).toEqual([
      ['signal', 'approve'],
      ['query', 'status'],
    ]);
    expect(handlers[0]?.description).toBe('A manager approves the order');
    expect(handlers[0]?.fields?.map((field) => field.label)).toEqual([
      'Approver',
    ]);
    // A schema that is not a tuple has no fields to draw, and the form asks for JSON.
    expect(handlers[1]?.fields).toBeUndefined();
  });
});

describe('handlers of a worker metadata answer', () => {
  const definition = {
    definition: {
      type: 'order',
      queryDefinitions: [{ name: 'progress', description: 'How far' }],
      signalDefinitions: [{ name: 'nudge' }, { name: '' }, { nope: 1 }],
      updateDefinitions: [{ name: 'amend' }],
    },
  };
  it('reads JSON and protobuf-JSON payloads and lists names by kind with no field', () => {
    for (const encoding of ['json/plain', 'json/protobuf']) {
      const handlers = handlersOfMetadata([
        payload(encoding, JSON.stringify(definition)),
      ]);
      expect(
        handlers.map((handler) => `${handler.kind}:${handler.name}`),
      ).toEqual(['query:progress', 'signal:nudge', 'update:amend']);
      expect(handlers.every((handler) => handler.fields === undefined)).toBe(
        true,
      );
    }
  });
  it('lists nothing for a payload it cannot read as JSON, and never guesses', () => {
    expect(handlersOfMetadata([payload('binary/encrypted', 'x')])).toEqual([]);
    expect(handlersOfMetadata([payload('json/plain', '{broken')])).toEqual([]);
    expect(handlersOfMetadata([payload('json/plain', '[]')])).toEqual([]);
    expect(handlersOfMetadata([])).toEqual([]);
  });
});

describe('the source of the forms', () => {
  const declared: ApplicationReading = {
    state: 'declared',
    source: 'workflows/manifest.ts',
    revision: '1',
    workflow,
  };
  const none: MetadataState = { state: 'not-needed' };
  it('waits while a read is outstanding', () => {
    expect(sourceOf({ state: 'waiting' }, none)).toBeUndefined();
    expect(
      sourceOf({ state: 'undeclared' }, { state: 'waiting' }),
    ).toBeUndefined();
  });
  it('prefers the manifest, which carries the schemas', () => {
    const source = sourceOf(declared, none);
    expect(source?.kind).toBe('manifest');
    expect(source && listsHandlers(source)).toBe(true);
    expect(source && checksArguments(source)).toBe(true);
  });
  it('falls back to what the worker reports, then to its refusal, then to nothing', () => {
    const observed = sourceOf(
      { state: 'undeclared' },
      { state: 'observed', handlers: [] },
    );
    expect(observed).toMatchObject({ kind: 'metadata', worker: 'answered' });
    expect(observed && checksArguments(observed)).toBe(false);
    expect(
      sourceOf({ state: 'undeclared' }, { state: 'no-worker' }),
    ).toMatchObject({
      kind: 'metadata',
      worker: 'absent',
    });
    expect(
      sourceOf(
        { state: 'unreadable', code: 'UNAVAILABLE', message: 'x' },
        { state: 'rejected' },
      ),
    ).toEqual({ kind: 'rejected' });
    expect(
      sourceOf(
        { state: 'undeclared' },
        { state: 'failed', code: 'UNAVAILABLE', message: 'x' },
      ),
    ).toEqual({ kind: 'none', failure: { code: 'UNAVAILABLE', message: 'x' } });
  });
  it('lists no handlers when the worker is absent or the metadata is refused, so a name is typed', () => {
    for (const metadata of [
      { state: 'no-worker' },
      { state: 'rejected' },
    ] as const) {
      const source = sourceOf({ state: 'undeclared' }, metadata);
      expect(source && listsHandlers(source)).toBe(false);
    }
  });
});

describe('a message recorded in the History', () => {
  const event = (eventId: string, type: string, attributes: unknown) =>
    ({ eventId, type, attributes }) as unknown as HistoryEvent;
  const events = [
    event('9', 'workflow-execution-signaled', { signalName: 'approve' }),
    event('8', 'workflow-execution-update-accepted', {
      protocolInstanceId: 'amend-9',
    }),
    event('3', 'workflow-execution-signaled', { signalName: 'approve' }),
  ];
  it('matches a signal by its name among events newer than the page had seen', () => {
    expect(
      findRecorded(events, { kind: 'signal', name: 'approve' }, 5)?.eventId,
    ).toBe('9');
    expect(
      findRecorded(events, { kind: 'signal', name: 'approve' }, 9),
    ).toBeUndefined();
    expect(
      findRecorded(events, { kind: 'signal', name: 'other' }, 0)?.eventId,
    ).not.toBe('9');
  });
  it('matches an update by its ID, in any of its update events', () => {
    expect(
      findRecorded(events, { kind: 'update', updateId: 'amend-9' }, 5)?.eventId,
    ).toBe('8');
    expect(
      findRecorded(events, { kind: 'update', updateId: 'amend-1' }, 0),
    ).toBeUndefined();
    const admitted = event('10', 'workflow-execution-update-admitted', {
      request: { meta: { updateId: 'amend-2' } },
    });
    expect(
      findRecorded([admitted], { kind: 'update', updateId: 'amend-2' }, 0)
        ?.eventId,
    ).toBe('10');
  });
  it('finds the newest event id, or 0 for a run with none', () => {
    expect(newestEventId(events)).toBe(9);
    expect(newestEventId([])).toBe(0);
  });
});

describe('what a query answered', () => {
  it('shows JSON, one value for one payload and a list for several', () => {
    expect(answerOf([payload('json/plain', '{"a":1}')])).toEqual({
      state: 'value',
      value: { a: 1 },
    });
    expect(
      answerOf([payload('json/plain', '1'), payload('json/plain', '"two"')]),
    ).toEqual({ state: 'value', value: [1, 'two'] });
    expect(answerOf([payload('binary/null', '')])).toEqual({
      state: 'value',
      value: null,
    });
  });
  it('names a payload it will not read, and says nothing for no payload', () => {
    expect(answerOf([payload('binary/encrypted', 'sealed')])).toEqual({
      state: 'encoded',
      encoding: 'binary/encrypted',
      bytes: 6,
    });
    expect(answerOf([payload('json/plain', '{broken')]).state).toBe('encoded');
    expect(answerOf([])).toEqual({ state: 'empty' });
  });
});

describe('whether a worker polls the run', () => {
  const reading = (count: number | undefined): ExplainReading =>
    ({
      state: 'read',
      explanation: {
        taskQueue:
          count === undefined
            ? { state: 'unavailable', code: 'UNAVAILABLE' }
            : {
                state: 'observed',
                name: 'orders',
                observedAt: 7,
                statistics: { state: 'unreported' },
                recentPollers: { state: 'reported', count },
              },
      },
    }) as unknown as ExplainReading;
  it('reads the explanation, and says nothing when it did not observe a count', () => {
    expect(presenceOfExplanation(reading(2))).toEqual({
      taskQueue: 'orders',
      recentPollers: 2,
      observedAt: 7,
    });
    expect(presenceOfExplanation(reading(undefined))).toBeUndefined();
    expect(presenceOfExplanation({ state: 'skipped' })).toBeUndefined();
    expect(workersOf(undefined)).toBe('unknown');
    expect(workersOf({ taskQueue: 'q', recentPollers: 0, observedAt: 1 })).toBe(
      'none',
    );
    expect(workersOf({ taskQueue: 'q', recentPollers: 1, observedAt: 1 })).toBe(
      'polling',
    );
  });
  it('finds the task queue in the description', () => {
    const described = (observation: unknown) =>
      ({ observation }) as unknown as WorkflowDescription;
    expect(
      queueOf(
        described({ executionConfig: { taskQueue: { name: 'orders' } } }),
      ),
    ).toBe('orders');
    expect(
      queueOf(described({ workflowExecutionInfo: { taskQueue: 'billing' } })),
    ).toBe('billing');
    expect(queueOf(described({}))).toBeUndefined();
  });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import Long from 'long';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import protobuf from 'protobufjs';
import {
  base64ToBytes,
  bytesToBase64,
  inspectFailure,
  inspectTemporalCallback,
  inspectTemporalLink,
  observedPendingWork,
  parseQueryPreset,
  referenceKey,
  failureSchema,
  protocolVersion,
  serializeQueryPreset,
  successSchema,
  workflowExecutionSchema,
  workflowUpdateSchema,
} from '../src/index.js';
import type { OperationEnvelope } from '../src/index.js';
import {
  inspectPayloadsOutcome,
  inspectSinglePayloadOutcome,
} from '../src/execution-outcome.js';
import type { ResolveResourceLink } from '../src/index.js';
import { encodeHistoryEvent } from '../src/history-events.js';
import {
  normalizeHistoryEvent,
  normalizeMessage,
} from '../src/server/protobuf.js';

test('protobuf normalization validates nested declared oneofs while keeping the wire layout', () => {
  assert.ok(proto instanceof protobuf.Root);
  const schema = proto.lookupType('temporal.api.workflow.v1.CallbackInfo');
  const valid = {
    callback: {
      links: [
        {
          workflowEvent: {
            workflowId: 'run',
            requestIdRef: { requestId: 'request' },
          },
        },
      ],
    },
  };
  assert.deepEqual(normalizeMessage(schema, schema.create(valid)), valid);
  const invalid = schema.create({
    callback: {
      links: [
        {
          workflowEvent: {
            eventRef: { eventId: Long.ONE },
            requestIdRef: { requestId: 'request' },
          },
        },
      ],
    },
  });
  assert.throws(
    () => normalizeMessage(schema, invalid),
    /Link\.WorkflowEvent\.reference/,
  );
});

test('Describe pending collections default to arrays and malformed collections fail', () => {
  const execution = workflowExecutionSchema.parse({
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'default',
    workflowId: 'workflow',
    runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
  });
  const observed = observedPendingWork(
    { pendingActivities: [{ activityId: 'activity' }] },
    execution,
    1,
  );
  assert.equal(observed.activities[0]?.activityId, 'activity');
  assert.equal(observed.activities[0]?.state, 'unspecified');
  assert.deepEqual(observed.children, []);
  assert.deepEqual(observed.nexus, []);
  assert.equal(observed.workflowTask, undefined);
  assert.throws(() =>
    observedPendingWork({ pendingChildren: {} }, execution, 1),
  );
});

test('Workflow Update completion requires one outcome and pending stages have none', () => {
  const update = {
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'default',
      workflowId: 'workflow',
      runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
    },
    updateId: 'update',
    observation: {},
  };
  const success = { type: 'success', payloads: [] };
  const failure = {
    type: 'failure',
    failure: { message: 'rejected', info: { type: 'unspecified' } },
  };
  for (const outcome of [success, failure]) {
    assert.equal(
      workflowUpdateSchema.safeParse({ ...update, stage: 'completed', outcome })
        .success,
      true,
    );
    assert.equal(
      workflowUpdateSchema.safeParse({ ...update, stage: 'accepted', outcome })
        .success,
      false,
    );
  }
  assert.equal(
    workflowUpdateSchema.safeParse({ ...update, stage: 'admitted' }).success,
    true,
  );
  assert.equal(
    workflowUpdateSchema.safeParse({ ...update, stage: 'completed' }).success,
    false,
  );
  assert.equal(
    workflowUpdateSchema.safeParse({
      ...update,
      stage: 'completed',
      outcome: { ...failure, ...success },
    }).success,
    false,
  );
});

test('a Failure exposes one typed info variant and preserves an independent cause', () => {
  const raw = {
    message: 'wrapper',
    activityFailureInfo: { scheduledEventId: '9007199254740993' },
    cause: { message: 'deadline', timeoutFailureInfo: { timeoutType: 1 } },
  };
  const failure = inspectFailure(raw);
  assert.ok(failure.info.type === 'activity');
  assert.equal(failure.info.attributes.scheduledEventId, '9007199254740993');
  assert.ok(failure.cause?.info.type === 'timeout');
  assert.equal(failure.cause.info.attributes.timeoutType, 1);
  assert.equal(
    inspectFailure({ message: 'no details' }).info.type,
    'unspecified',
  );
  assert.throws(
    () => inspectFailure({ ...raw, timeoutFailureInfo: {} }),
    /multiple info/,
  );
  assert.equal(raw.cause.timeoutFailureInfo.timeoutType, 1);
});

test('links distinguish event, request, and unspecified references without inventing IDs', () => {
  const byEvent = inspectTemporalLink({
    workflowEvent: { eventRef: { eventId: '9007199254740993' } },
  });
  assert.ok(
    byEvent.type === 'workflow-event' && byEvent.reference.type === 'event',
  );
  assert.equal(byEvent.reference.eventId, '9007199254740993');
  const byRequest = inspectTemporalLink({
    workflowEvent: { requestIdRef: { requestId: 'request' } },
  });
  assert.ok(
    byRequest.type === 'workflow-event' &&
      byRequest.reference.type === 'request',
  );
  assert.equal(byRequest.reference.requestId, 'request');
  const withoutReference = inspectTemporalLink({
    workflowEvent: { workflowId: 'workflow' },
  });
  assert.ok(withoutReference.type === 'workflow-event');
  assert.equal(withoutReference.reference.type, 'unspecified');
  assert.equal(inspectTemporalLink({ futureTarget: {} }).type, 'unknown');
  assert.throws(
    () => inspectTemporalLink({ workflow: {}, activity: {} }),
    /multiple target/,
  );
  assert.throws(
    () =>
      inspectTemporalLink({
        workflowEvent: { eventRef: {}, requestIdRef: {} },
      }),
    /multiple reference/,
  );
});

test('a callback has one destination and projects its recorded links', () => {
  const callback = inspectTemporalCallback({
    nexusHandler: {
      taskQueueName: 'queue',
      service: 'delivery',
      operation: 'complete',
    },
    links: [{ batchJob: { jobId: 'job' } }],
  });
  assert.ok(callback.type === 'nexus-handler');
  assert.equal(callback.taskQueueName, 'queue');
  assert.deepEqual(callback.links, [{ type: 'batch-job', jobId: 'job' }]);
  assert.deepEqual(inspectTemporalCallback({ internal: { data: 'AA==' } }), {
    type: 'internal',
    data: 'AA==',
    links: [],
  });
  assert.throws(
    () => inspectTemporalCallback({ nexus: {}, internal: {} }),
    /multiple destination/,
  );
});

test('standalone Activity and Nexus outcomes preserve payload cardinality and reject conflicting variants', () => {
  assert.deepEqual(inspectPayloadsOutcome({ result: {} }, 'result'), {
    type: 'success',
    payloads: [],
  });
  assert.deepEqual(inspectSinglePayloadOutcome({ result: { data: 'AA==' } }), {
    type: 'success',
    payloads: [{ data: 'AA==' }],
  });
  assert.throws(
    () => inspectSinglePayloadOutcome({ result: {}, failure: {} }),
    /exactly one/,
  );
  assert.throws(() => inspectPayloadsOutcome({}, 'result'), /exactly one/);
});

test('History inspection preserves the raw event and encoded payload for SDK replay', () => {
  const { HistoryEvent } = proto.temporal.api.history.v1;
  const event = HistoryEvent.create({
    eventId: Long.fromString('9007199254740993'),
    eventType:
      proto.temporal.api.enums.v1.EventType
        .EVENT_TYPE_WORKFLOW_EXECUTION_STARTED,
    eventTime: { seconds: Long.fromString('1762012012') },
    taskId: Long.fromString('9007199254740994'),
    workerMayIgnore: true,
    workflowExecutionStartedEventAttributes: {
      attempt: 2,
      input: {
        payloads: [
          {
            data: Uint8Array.from([0, 128, 255]),
            metadata: { encoding: Uint8Array.from([1, 255]) },
          },
        ],
      },
    },
  });
  const inspected = normalizeHistoryEvent(event);
  assert.ok(inspected.type === 'workflow-execution-started');
  assert.equal(inspected.attributes.attempt, 2);
  const raw = encodeHistoryEvent(inspected);
  assert.deepEqual(raw, normalizeMessage(HistoryEvent, event));
  assert.ok(proto instanceof protobuf.Root);
  const reflected = proto.lookupType('temporal.api.history.v1.HistoryEvent');
  assert.deepEqual(
    reflected.encode(reflected.fromObject(raw)).finish(),
    reflected.encode(event).finish(),
  );
});

test('SDK DTO preserves large IDs, unknown numeric variants, nanoseconds, and bytes', () => {
  const { HistoryEvent } = proto.temporal.api.history.v1;
  const event = HistoryEvent.decode(
    HistoryEvent.encode(
      HistoryEvent.create({
        eventId: Long.fromString('9007199254741993'),
        eventTime: {
          seconds: Long.fromString('1762012012'),
          nanos: 999_999_999,
        },
        eventType: 16001 as temporal.api.enums.v1.EventType,
        workflowExecutionStartedEventAttributes: {
          input: {
            payloads: [
              {
                metadata: { encoding: new Uint8Array([0xff]) },
                data: new Uint8Array([0, 1, 255]),
              },
            ],
          },
        },
      }),
    ).finish(),
  );
  const result = normalizeMessage(HistoryEvent, event);
  assert.equal(result.eventId, '9007199254741993');
  assert.equal(result.eventType, 16001);
  assert.deepEqual(result.eventTime, {
    seconds: '1762012012',
    nanos: 999_999_999,
  });
  assert.deepEqual(result.workflowExecutionStartedEventAttributes, {
    input: { payloads: [{ metadata: { encoding: '/w==' }, data: 'AAH/' }] },
  });
  assert.deepEqual(
    base64ToBytes(bytesToBase64(new Uint8Array([0, 1, 255]))),
    new Uint8Array([0, 1, 255]),
  );
});

test('arbitrary unknown binary fields do not appear in the inspection DTO', () => {
  const { HistoryEvent } = proto.temporal.api.history.v1;
  // event_id=1 followed by an unrecognized varint at field 125.
  const event = HistoryEvent.decode(
    Uint8Array.from([0x08, 0x01, 0xe8, 0x07, 0x2a]),
  );
  assert.deepEqual(normalizeMessage(HistoryEvent, event), { eventId: '1' });
});

test('exact references and raw query presets round-trip without cursor or selection', () => {
  const execution = workflowExecutionSchema.parse({
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'testing',
    workflowId: 'unrelated/💡',
    runId: '3cf33169-e172-4aa3-8130-a1bf1af1bc74',
  });
  assert.equal(
    referenceKey(execution),
    referenceKey(
      workflowExecutionSchema.parse(JSON.parse(JSON.stringify(execution))),
    ),
  );
  const resolveResourceLink: ResolveResourceLink = (reference) => {
    if (reference.kind !== 'workflow-execution') return undefined;
    const path = [
      reference.connectionId,
      reference.namespace,
      reference.workflowId,
      reference.runId,
    ].map(encodeURIComponent);
    return `/workflows/${path.join('/')}`;
  };
  assert.equal(
    resolveResourceLink(execution),
    '/workflows/local/testing/unrelated%2F%F0%9F%92%A1/3cf33169-e172-4aa3-8130-a1bf1af1bc74',
  );
  assert.equal(
    resolveResourceLink({ kind: 'connection', connectionId: 'local' }),
    undefined,
  );
  const preset = {
    version: 1 as const,
    criteria: {
      namespace: 'testing',
      query: 'WorkflowId = "ab 💡" ORDER BY StartTime DESC',
    },
  };
  assert.deepEqual(parseQueryPreset(serializeQueryPreset(preset)), preset);
  assert.throws(() =>
    parseQueryPreset(JSON.stringify({ ...preset, cursor: 'AA==' })),
  );
});

test('the operation envelopes accept the receipt a guarded write returns and no other extra key', () => {
  const receipt = { operationId: 'workflow.start', requestId: 'request' };
  const success = {
    version: protocolVersion,
    ok: true,
    data: { execution: { workflowId: 'run' } },
  };
  assert.deepEqual(
    successSchema.parse({ ...success, receipt }).receipt,
    receipt,
  );
  assert.equal(successSchema.safeParse(success).success, true);
  assert.equal(
    successSchema.safeParse({ ...success, extra: 1 }).success,
    false,
  );
  const failure = {
    version: protocolVersion,
    ok: false,
    error: {
      code: 'UNKNOWN_OUTCOME',
      operationId: 'workflow.start',
      message: 'unknown',
      outcome: 'unknown',
      retry: 'reconcile-first',
    },
  };
  assert.equal(failureSchema.safeParse({ ...failure, receipt }).success, true);
  assert.equal(
    failureSchema.safeParse({ ...failure, extra: 1 }).success,
    false,
  );
  // The exported type carries the receipt the schemas accept, so a typed envelope can hold one.
  const typed: OperationEnvelope<unknown> = successSchema.parse({
    ...success,
    receipt,
  }) as OperationEnvelope<unknown>;
  const typedWithReceipt: OperationEnvelope<unknown> = {
    version: protocolVersion,
    ok: true,
    data: null,
    receipt,
  };
  assert.deepEqual(typed.receipt, typedWithReceipt.receipt);
});

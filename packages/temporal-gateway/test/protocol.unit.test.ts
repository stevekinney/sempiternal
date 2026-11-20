import assert from 'node:assert/strict';
import { test } from 'node:test';
import Long from 'long';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import {
  base64ToBytes,
  bytesToBase64,
  parseQueryPreset,
  referenceKey,
  serializeQueryPreset,
  workflowExecutionSchema,
} from '../src/index.js';
import type { ResolveResourceLink } from '../src/index.js';
import { normalizeMessage } from '../src/server/protobuf.js';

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

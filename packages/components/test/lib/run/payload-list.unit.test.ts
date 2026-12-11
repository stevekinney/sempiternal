import type { HistoryEvent, WirePayload } from 'sempiternal-web';
import { describe, expect, it } from 'vitest';
import {
  attributeSlot,
  estimatedPayloadRows,
  fieldPathOf,
  inlineLimitBytes,
  readingOf,
  recordedPayloadsOf,
  sizeText,
} from '../../../src/lib/run/payload-list.js';

const text = (value: string) => Buffer.from(value).toString('base64');
const json = (value: unknown): WirePayload => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});
const encrypted: WirePayload = {
  metadata: { encoding: text('binary/encrypted') },
  data: text('ciphertext-bytes'),
};
const event = (
  type: string,
  eventId: string,
  attributes: Record<string, unknown> = {},
) =>
  ({
    type,
    eventId,
    eventType: 0,
    metadata: {},
    attributes,
  }) as unknown as HistoryEvent;

describe('readingOf', () => {
  it('reads a payload whose encoding the page knows', () => {
    expect(readingOf(json({ a: 1 }))).toEqual({
      state: 'plain',
      encoding: 'json/plain',
      value: { a: 1 },
    });
  });
  it('keeps an encrypted payload encoded', () => {
    expect(readingOf(encrypted)).toEqual({
      state: 'encoded',
      encoding: 'binary/encrypted',
      encrypted: true,
    });
  });
  it('keeps an encoding with no reader encoded, without calling it encrypted', () => {
    expect(
      readingOf({
        metadata: { encoding: text('binary/protobuf') },
        data: text('x'),
      }),
    ).toEqual({
      state: 'encoded',
      encoding: 'binary/protobuf',
      encrypted: false,
    });
  });
  it('does not draw a payload over the inline limit', () => {
    const big = json({ text: 'x'.repeat(inlineLimitBytes) });
    expect(readingOf(big)).toEqual({
      state: 'too-large',
      encoding: 'json/plain',
    });
  });
  it('has nothing to say about a payload with no encoding and no data', () => {
    expect(readingOf({})).toBeUndefined();
  });
});

describe('recordedPayloadsOf', () => {
  const events = [
    event('workflow-execution-started', '1', {
      input: { payloads: [json({ region: 'us-west' }), encrypted] },
    }),
    event('activity-task-scheduled', '5', {
      activityType: { name: 'chargeCard' },
      input: { payloads: [json('4242')] },
    }),
    event('activity-task-completed', '7', {
      scheduledEventId: '5',
      result: { payloads: [json({ ok: true })] },
    }),
    event('workflow-execution-signaled', '8', {
      signalName: 'approve',
      input: { payloads: [json(true)] },
    }),
    event('workflow-execution-completed', '9', {
      result: { payloads: [json('paid')] },
    }),
    event('timer-fired', '10'),
  ];
  const found = recordedPayloadsOf(events);

  it('lists the workflow input, activity input and result, signal input and workflow result in order', () => {
    expect(
      found.map((item) => `${item.prefix} ${item.subject}`.trim()),
    ).toEqual([
      'Workflow input',
      'Workflow input',
      'Input to chargeCard',
      'Result of chargeCard',
      'Signal approve',
      'Workflow result',
    ]);
    expect(found.map((item) => item.kind)).toEqual([
      'Input',
      'Input',
      'Input',
      'Result',
      'Signal',
      'Result',
    ]);
  });
  it('gives each payload an address made of its event and its place in the list', () => {
    expect(found.map((item) => item.id)).toEqual([
      '1-0',
      '1-1',
      '5-0',
      '7-0',
      '8-0',
      '9-0',
    ]);
  });
  it('says how many payloads the event holds, so two arguments of one event read apart', () => {
    expect(found.map((item) => item.count)).toEqual([2, 2, 1, 1, 1, 1]);
  });
  it('names the size of each payload as recorded', () => {
    expect(found[1]?.bytes).toBe('ciphertext-bytes'.length);
  });
  it('addresses a payload by the wire name of its event slot', () => {
    expect(attributeSlot('workflow-execution-started')).toBe(
      'workflowExecutionStartedEventAttributes',
    );
    expect(fieldPathOf(found[1] as never)).toEqual([
      'workflowExecutionStartedEventAttributes',
      'input',
      'payloads',
      1,
    ]);
  });
});

describe('sizeText', () => {
  it.each([
    [1, '1 byte'],
    [69, '69 bytes'],
    [2048, '2.0 KB'],
    [1.8 * 1024 * 1024, '1.8 MB'],
  ])('reads %s as %s', (bytes, expected) => {
    expect(sizeText(bytes)).toBe(expected);
  });
});

describe('estimatedPayloadRows', () => {
  it('follows the length of the run, never below one row', () => {
    expect(estimatedPayloadRows(undefined)).toBe(3);
    expect(estimatedPayloadRows(1)).toBe(1);
    expect(estimatedPayloadRows(30)).toBe(10);
    expect(estimatedPayloadRows(10_000)).toBe(40);
  });
});

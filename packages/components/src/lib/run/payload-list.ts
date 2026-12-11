// The payloads a run recorded, found in its History: the workflow's input and result, each
// activity's input and result, and each signal's input. A payload is read as what it says it is only
// when its encoding is one the page knows how to read (`json/plain`, `text/plain`, `binary/null`);
// anything else (an encrypted payload, an encoding the page has no reader for) stays encoded until
// the person presses `Decode with codec`, because a payload is decoded on purpose and never guessed
// at. Pure functions over the events the page has read.

import type { HistoryEvent, WirePayload, WireValue } from 'sempiternal-web';
import { base64ToBytes } from 'sempiternal-web';
import { interpretPayload } from 'sempiternal-web/codecs';

/**
 * A payload larger than this is not drawn inline: it is named by its size and the event that holds
 * it. 64 KiB is already a long document in an inspector that opens every branch.
 */
export const inlineLimitBytes = 64 * 1024;

export type PayloadKind = 'Input' | 'Result' | 'Signal';

export type PayloadField = 'input' | 'result';

/** What the page knows of a payload before any codec has run. */
export type PayloadReading =
  | { state: 'plain'; encoding: string; value: WireValue }
  | { state: 'too-large'; encoding: string }
  | { state: 'encoded'; encoding: string | undefined; encrypted: boolean };

export type RecordedPayload = {
  /** The address's `?payload=` value: the event, then the payload's place in its list. */
  id: string;
  eventId: string;
  eventType: string;
  field: PayloadField;
  index: number;
  /**
   * How many payloads the event's field holds, so two arguments of one call can be told apart:
   * `index` is this one's place among them.
   */
  count: number;
  /** `Input to`, `Result of`, `Workflow input`, `Workflow result` or `Signal`. */
  prefix: string;
  /** The activity or signal name, set in monospace after the prefix. */
  subject: string;
  kind: PayloadKind;
  signal: boolean;
  payload: WirePayload;
  bytes: number;
  reading: PayloadReading;
};

type Record_ = Record<string, unknown>;
const record = (value: unknown): Record_ | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** The size of a payload's data in bytes, as it is recorded (before any codec). */
export function byteSize(payload: WirePayload): number {
  if (payload.data === undefined) return 0;
  try {
    return base64ToBytes(payload.data).length;
  } catch {
    return 0;
  }
}

/** How a size reads in a chip: `69 bytes`, `1.8 MB`. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The encoding a payload names, or `undefined` when it names none or names it unreadably. */
export function encodingOf(payload: WirePayload): string | undefined {
  const encoded = payload.metadata?.encoding;
  if (encoded === undefined) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      base64ToBytes(encoded),
    );
  } catch {
    return undefined;
  }
}

/** Reads one recorded payload as far as the page may without a codec. */
export function readingOf(payload: WirePayload): PayloadReading | undefined {
  const encoding = encodingOf(payload);
  const size = byteSize(payload);
  const interpretation = interpretPayload(payload);
  if (interpretation.state === 'absent') return undefined;
  if (interpretation.state === 'interpreted') {
    if (size > inlineLimitBytes)
      return { state: 'too-large', encoding: interpretation.encoding };
    return {
      state: 'plain',
      encoding: interpretation.encoding,
      value: interpretation.value,
    };
  }
  return {
    state: 'encoded',
    encoding,
    encrypted: encoding === 'binary/encrypted',
  };
}

/**
 * The attribute slot of an event as the wire names it, which is how a payload is addressed:
 * `workflow-execution-started` is `workflowExecutionStartedEventAttributes`.
 */
export function attributeSlot(type: string): string {
  const [first = '', ...rest] = type.split('-');
  return `${first}${rest.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join('')}EventAttributes`;
}

/** The place of a payload, for `payload.decode`: its event, then the path inside the event. */
export function fieldPathOf(
  payload: Pick<RecordedPayload, 'eventType' | 'field' | 'index'>,
): (string | number)[] {
  return [
    attributeSlot(payload.eventType),
    payload.field,
    'payloads',
    payload.index,
  ];
}

const payloadsOf = (value: unknown): WirePayload[] => {
  const list = record(value)?.payloads;
  return Array.isArray(list) ? (list as WirePayload[]) : [];
};

/** Every payload the events record, in the order the events were recorded. */
export function recordedPayloadsOf(
  events: readonly HistoryEvent[],
): RecordedPayload[] {
  const byId = new Map(events.map((event) => [event.eventId, event]));
  const found: RecordedPayload[] = [];
  const add = (
    event: HistoryEvent,
    field: PayloadField,
    value: unknown,
    label: { prefix: string; subject: string; kind: PayloadKind },
  ) => {
    const list = payloadsOf(value);
    list.forEach((payload, index) => {
      const reading = readingOf(payload);
      if (reading === undefined) return;
      found.push({
        id: `${event.eventId}-${index}`,
        eventId: event.eventId,
        eventType: event.type,
        field,
        index,
        // The whole list, not the payloads that are drawn, so the position matches `index`.
        count: list.length,
        ...label,
        signal: label.kind === 'Signal',
        payload,
        bytes: byteSize(payload),
        reading,
      });
    });
  };
  for (const event of events) {
    const attributes = record(event.attributes) ?? {};
    switch (event.type) {
      case 'workflow-execution-started':
        add(event, 'input', attributes.input, {
          prefix: 'Workflow input',
          subject: '',
          kind: 'Input',
        });
        break;
      case 'workflow-execution-completed':
        add(event, 'result', attributes.result, {
          prefix: 'Workflow result',
          subject: '',
          kind: 'Result',
        });
        break;
      case 'activity-task-scheduled':
        add(event, 'input', attributes.input, {
          prefix: 'Input to',
          subject: text(record(attributes.activityType)?.name) ?? 'activity',
          kind: 'Input',
        });
        break;
      case 'activity-task-completed': {
        // The completed event points at the event that scheduled it, which names the activity.
        const scheduled = byId.get(String(attributes.scheduledEventId));
        const name = text(
          record(record(scheduled?.attributes)?.activityType)?.name,
        );
        add(event, 'result', attributes.result, {
          prefix: 'Result of',
          subject: name ?? 'activity',
          kind: 'Result',
        });
        break;
      }
      case 'workflow-execution-signaled':
        add(event, 'input', attributes.input, {
          prefix: 'Signal',
          subject: text(attributes.signalName) ?? '',
          kind: 'Signal',
        });
        break;
    }
  }
  return found;
}

/**
 * How many rows a payload list is likely to draw before the events are read. A round of work
 * (a workflow task, then an activity scheduled, started and completed) records about six events
 * and two payloads, so a third of the run's length is the count, and the run's own input is the
 * least a run can have. The placeholder holds that many rows; a run that differs grows or
 * shrinks at the end of the list, never above it.
 */
export function estimatedPayloadRows(historyLength: number | undefined) {
  if (historyLength === undefined) return 3;
  return Math.min(40, Math.max(1, Math.round(historyLength / 3)));
}

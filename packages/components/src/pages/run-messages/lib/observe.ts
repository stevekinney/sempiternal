// Seeing a message in the History. A signal or an update is proved to have reached the run when
// the History records it, so the page looks at the newest events after sending, a bounded number
// of times, and says what it found. A message is matched by what it names (a signal by its name, an
// update by its ID) among events newer than the newest the page had already seen.
import type { HistoryEvent } from 'sempiternal-web';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const updateIdOf = (event: HistoryEvent): string | undefined => {
  const attributes: unknown = event.attributes;
  if (!isRecord(attributes)) return undefined;
  if (typeof attributes.protocolInstanceId === 'string')
    return attributes.protocolInstanceId;
  const request = attributes.request;
  const meta = isRecord(request) ? request.meta : undefined;
  return isRecord(meta) && typeof meta.updateId === 'string'
    ? meta.updateId
    : undefined;
};

export type Wanted =
  { kind: 'signal'; name: string } | { kind: 'update'; updateId: string };

const newer = (event: HistoryEvent, after: number) =>
  Number(event.eventId) > after;

/** The event that records the message, if the History has one newer than `after`. */
export function findRecorded(
  events: readonly HistoryEvent[],
  wanted: Wanted,
  after: number,
): HistoryEvent | undefined {
  return events.find((event) => {
    if (!newer(event, after)) return false;
    if (wanted.kind === 'signal') {
      const attributes: unknown = event.attributes;
      return (
        event.type === 'workflow-execution-signaled' &&
        isRecord(attributes) &&
        attributes.signalName === wanted.name
      );
    }
    return (
      event.type.startsWith('workflow-execution-update-') &&
      updateIdOf(event) === wanted.updateId
    );
  });
}

/** The highest event id in a page, which is where "newer" starts for the next message. */
export const newestEventId = (events: readonly HistoryEvent[]): number =>
  events.reduce((newest, event) => Math.max(newest, Number(event.eventId)), 0);

/** How many times the page looks, and how long it waits between looks. */
export const lookCount = 12;
export const lookIntervalMs = 1000;

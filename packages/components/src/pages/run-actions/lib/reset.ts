// What a reset does, worked out from the History the page has read. A reset starts a new run whose
// History keeps the events before the one it starts after, so the work whose first event comes at
// or after that point runs again. The event lookup checks an Event ID against the History, because
// `workflow.reset-points` pages through boundaries and takes no event to look for.
import type { HistoryEvent } from 'sempiternal-web';
import {
  eventMilliseconds,
  itemsOf,
} from '../../../lib/run/run-derivations.js';
import type { ResetPoint } from '../operations.js';

/** Temporal's Workflow Task started, completed, timed out and failed: where a reset can start after. */
export const eligibleTypes: ReadonlySet<number> = new Set([6, 7, 8, 9]);

/** Reset points come ten History events at a time. */
export const resetPageSize = 10;

const words = (type: string) => type.replace(/-/g, ' ');

/** `After #3 workflow task started, before #5 activity task scheduled`, naming only the events on the same page. */
export function aroundPoint(point: ResetPoint): string {
  return [
    point.previous &&
      `After #${point.previous.eventId} ${words(point.previous.type)}`,
    point.next && `before #${point.next.eventId} ${words(point.next.type)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

export type Rerun = { kind: 'activity' | 'timer' | 'child'; name: string };

export type ResetEffects = {
  /** How many events the new run keeps: those before the point. */
  kept: number;
  rerun: Rerun[];
};

/** What a reset after this boundary keeps and runs again. */
export function effectsOf(
  boundaryEventId: string,
  events: readonly HistoryEvent[],
): ResetEffects {
  const boundary = Number(boundaryEventId);
  const first = events[0];
  const zero =
    (first === undefined ? undefined : eventMilliseconds(first)) ?? 0;
  const items = itemsOf(events, { zero, nowMilliseconds: undefined });
  return {
    kept: boundary - 1,
    rerun: items
      .filter((item) => Number(item.openingEventId) >= boundary)
      .sort((a, b) => Number(a.openingEventId) - Number(b.openingEventId))
      .map(({ kind, name }) => ({ kind, name })),
  };
}

export type Lookup =
  { ok: true; eventId: string; text: string } | { ok: false; text: string };

/** Checks an Event ID the person typed against the events read, in the words the field says. */
export function lookupEvent(
  typed: string,
  events: readonly HistoryEvent[],
  complete: boolean,
): Lookup {
  const id = Number(typed.trim());
  if (!Number.isInteger(id) || id < 1)
    return { ok: false, text: 'Enter an Event ID, such as 4.' };
  const found = events.find((event) => Number(event.eventId) === id);
  if (found === undefined) {
    const last = events.at(-1)?.eventId;
    return {
      ok: false,
      text:
        complete && last !== undefined
          ? `This run has no event #${id}. Its history ends at #${last}.`
          : `Event #${id} is not in the part of the history this page has read.`,
    };
  }
  if (found.eventType === undefined || !eligibleTypes.has(found.eventType))
    return {
      ok: false,
      text: `Event #${id} (${words(found.type)}) is not a workflow task event, so a reset cannot start after it. Choose a workflow task started, completed, timed out or failed event.`,
    };
  return {
    ok: true,
    eventId: String(id),
    text: `Event #${id} is a reset point. It is selected above.`,
  };
}

export const rerunWord = (kind: Rerun['kind']) =>
  kind === 'child' ? 'Child workflow' : kind === 'timer' ? 'Timer' : 'Activity';

/** The words for a reset boundary's Event type code, which `prepare` returns without a name. */
export const boundaryWords = (eventType: number) =>
  ({
    6: 'workflow task started',
    7: 'workflow task completed',
    8: 'workflow task timed out',
    9: 'workflow task failed',
  })[eventType] ?? 'workflow task';

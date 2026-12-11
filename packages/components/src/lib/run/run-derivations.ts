// What a run's History says about its work over time: one item per Activity, Timer and Child
// Workflow, with when it was scheduled, when it started and how it ended. Pure functions over the
// events the page has read, so the chart and the pending list agree and the derivations can be
// tested without a page. Times are milliseconds from the start of the run.

import type { HistoryEvent } from 'sempiternal-web';

export type ItemKind = 'activity' | 'timer' | 'child';
/** How an item ended. `stopped` is an item still open when its run closed. */
export type ItemOutcome =
  'open' | 'completed' | 'failed' | 'timed-out' | 'canceled' | 'stopped';

export type RunItem = {
  key: string;
  kind: ItemKind;
  name: string;
  /** When the item was scheduled, started or initiated. */
  from: number;
  /** When it ended, or the moment the chart is drawn for an item that is still open. */
  to: number;
  /** When a worker took an Activity, so the time before it is time spent waiting. */
  startedAt: number | undefined;
  attempt: number | undefined;
  outcome: ItemOutcome;
  /** The Event that opened it, which the chart links to. */
  openingEventId: string;
};

/** An event's time in milliseconds since the epoch, or `undefined` when it carries none. */
export function eventMilliseconds(event: HistoryEvent): number | undefined {
  const time = event.eventTime;
  if (time === undefined || time.seconds === undefined) return undefined;
  return Number(time.seconds) * 1000 + Math.floor((time.nanos ?? 0) / 1e6);
}

type Open = {
  kind: ItemKind;
  name: string;
  from: number;
  startedAt?: number;
  attempt?: number;
  openingEventId: string;
};

const named = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === 'string' && name !== '' ? name : undefined;
};

const closing = (event: HistoryEvent): ItemOutcome | undefined => {
  if (event.type.endsWith('-completed')) return 'completed';
  if (event.type.endsWith('-failed')) return 'failed';
  if (event.type.endsWith('-timed-out')) return 'timed-out';
  if (event.type.endsWith('-canceled') || event.type.endsWith('-terminated'))
    return 'canceled';
  return undefined;
};

/**
 * The items of a run. `endMilliseconds` is when the run closed, or `undefined` while it is open:
 * an item with no ending then ends at `nowMilliseconds`, and an open run draws nothing that had not
 * happened by then. `zero` is the run's start.
 */
export function itemsOf(
  events: readonly HistoryEvent[],
  options: { zero: number; nowMilliseconds: number | undefined },
): RunItem[] {
  const { zero, nowMilliseconds } = options;
  const at = (event: HistoryEvent) => (eventMilliseconds(event) ?? zero) - zero;
  const opened = new Map<string, Open>();
  const finished: (Open & { to: number; outcome: ItemOutcome })[] = [];
  const close = (id: string | undefined, to: number, outcome: ItemOutcome) => {
    if (id === undefined) return;
    const item = opened.get(id);
    if (item === undefined) return;
    opened.delete(id);
    finished.push({ ...item, to, outcome });
  };
  for (const event of events) {
    const attributes = (event.attributes ?? {}) as Record<string, unknown>;
    const id = event.eventId;
    switch (event.type) {
      case 'activity-task-scheduled':
        opened.set(id, {
          kind: 'activity',
          name:
            named(attributes.activityType) ??
            String(attributes.activityId ?? 'activity'),
          from: at(event),
          openingEventId: id,
        });
        break;
      case 'activity-task-started': {
        const item = opened.get(String(attributes.scheduledEventId));
        if (item !== undefined) {
          item.startedAt = at(event);
          if (typeof attributes.attempt === 'number')
            item.attempt = attributes.attempt;
        }
        break;
      }
      case 'activity-task-completed':
      case 'activity-task-failed':
      case 'activity-task-timed-out':
      case 'activity-task-canceled':
        close(
          String(attributes.scheduledEventId),
          at(event),
          closing(event) ?? 'completed',
        );
        break;
      case 'timer-started':
        opened.set(id, {
          kind: 'timer',
          name: String(attributes.timerId ?? 'timer'),
          from: at(event),
          openingEventId: id,
        });
        break;
      case 'timer-fired':
        close(String(attributes.startedEventId), at(event), 'completed');
        break;
      case 'timer-canceled':
        close(String(attributes.startedEventId), at(event), 'canceled');
        break;
      case 'start-child-workflow-execution-initiated':
        opened.set(id, {
          kind: 'child',
          name:
            named(attributes.workflowType) ??
            String(attributes.workflowId ?? 'child workflow'),
          from: at(event),
          openingEventId: id,
        });
        break;
      case 'child-workflow-execution-started': {
        const item = opened.get(String(attributes.initiatedEventId));
        if (item !== undefined) item.startedAt = at(event);
        break;
      }
      case 'child-workflow-execution-completed':
      case 'child-workflow-execution-failed':
      case 'child-workflow-execution-timed-out':
      case 'child-workflow-execution-canceled':
      case 'child-workflow-execution-terminated':
        close(
          String(attributes.initiatedEventId),
          at(event),
          closing(event) ?? 'completed',
        );
        break;
      case 'start-child-workflow-execution-failed':
        close(String(attributes.initiatedEventId), at(event), 'failed');
        break;
    }
  }
  const lastEvent = events.at(-1);
  const runEnd =
    nowMilliseconds === undefined
      ? lastEvent === undefined
        ? 0
        : at(lastEvent)
      : nowMilliseconds - zero;
  const items: RunItem[] = [
    ...finished,
    ...[...opened.values()].map((item) => ({
      ...item,
      to: runEnd,
      outcome: (nowMilliseconds === undefined
        ? 'stopped'
        : 'open') as ItemOutcome,
    })),
  ].map((item) => ({
    key: `${item.kind}:${item.openingEventId}`,
    kind: item.kind,
    name: item.name,
    from: item.from,
    to: Math.max(item.to, item.from),
    startedAt: item.startedAt,
    attempt: item.attempt,
    outcome: item.outcome,
    openingEventId: item.openingEventId,
  }));
  return items.sort((left, right) => left.from - right.from);
}

/**
 * The name of the activity a pending item stands for. The explanation names a pending Activity by
 * its id, which is rarely a name a person reads; the Event that scheduled it carries the type.
 */
export function activityNameAt(
  events: readonly HistoryEvent[],
  scheduledEventId: string | undefined,
): string | undefined {
  if (scheduledEventId === undefined) return undefined;
  const event = events.find(
    (candidate) => candidate.eventId === scheduledEventId,
  );
  if (event === undefined || event.type !== 'activity-task-scheduled')
    return undefined;
  return named(event.attributes?.activityType);
}

/** The retry policy's maximum attempts for the activity scheduled at an Event; 0 means no limit. */
export function maximumAttemptsAt(
  events: readonly HistoryEvent[],
  scheduledEventId: string | undefined,
): number | undefined {
  if (scheduledEventId === undefined) return undefined;
  const event = events.find(
    (candidate) => candidate.eventId === scheduledEventId,
  );
  if (event === undefined || event.type !== 'activity-task-scheduled')
    return undefined;
  const policy = event.attributes?.retryPolicy;
  if (typeof policy !== 'object' || policy === null) return undefined;
  const attempts = Number(
    (policy as { maximumAttempts?: unknown }).maximumAttempts ?? 0,
  );
  return Number.isFinite(attempts) ? attempts : undefined;
}

/** `+1.2 s`-style elapsed time: the number the chart's axis and a bar's facts use. */
export function elapsed(milliseconds: number): string {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${trim(seconds.toFixed(seconds < 10 ? 2 : 1))} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  if (minutes < 60) return `${minutes} min ${rest} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes - hours * 60} min`;
}
const trim = (text: string) => text.replace(/\.?0+$/, '');

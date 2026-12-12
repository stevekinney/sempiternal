// What a task queue page says about one queue and one task type, from the sections the gateway
// returns. Every value the server did not report is drawn as `Not reported by the server` and never
// as zero, and every time is read in UTC.
import type { PreciseTime, TaskQueueSection } from 'sempiternal-web';

export const taskTypes = ['workflow', 'activity', 'nexus'] as const;
export type QueueTaskType = (typeof taskTypes)[number];

export const taskTypeWord: Readonly<Record<QueueTaskType, string>> = {
  workflow: 'Workflow',
  activity: 'Activity',
  nexus: 'Nexus',
};

/** The task type a link named, or `undefined` for a word that is none of the three. */
export function parseTaskType(
  value: string | undefined,
): QueueTaskType | undefined {
  return taskTypes.find((type) => type === value);
}

export const absent = 'Not reported by the server';

const two = (value: number) => String(value).padStart(2, '0');

/** `21:42:10`, the 24-hour UTC clock every time on this page uses. */
export function clock(milliseconds: number): string {
  const date = new Date(milliseconds);
  return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
}

/** A whole number written with a thousands separator, from the decimal string the contract uses. */
export function groupDigits(decimal: string): string {
  const negative = decimal.startsWith('-');
  const digits = negative ? decimal.slice(1) : decimal;
  return `${negative ? '-' : ''}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** A rate per second with at most two decimals and no trailing zeros. */
export function rateText(rate: number): string {
  const rounded = Math.round(rate * 100) / 100;
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** `38 s`, `3 min`, `2 h 5 min`: how long something has waited, from milliseconds. */
export function durationText(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** The age of the oldest task, as the server reports it. */
export function ageText(age: PreciseTime | undefined): string | undefined {
  if (age === undefined) return undefined;
  return durationText(Number(age.seconds) * 1000 + age.nanos / 1_000_000);
}

/** `1 s ago`, `3 min ago`. */
export function agoText(milliseconds: number): string {
  return `${durationText(milliseconds)} ago`;
}

export type QueueStatus = 'Stuck' | 'Backlog' | 'No backlog' | 'Not reported';

export type PollerFacts = {
  count: number;
  /** When the newest poll happened, in milliseconds; absent when no poller reports it. */
  lastPollAt: number | undefined;
};

type Statistics = Extract<
  TaskQueueSection<'statistics'>,
  { state: 'reported' }
>['statistics'];

export type StatisticsFacts = {
  status: QueueStatus;
  headline: string;
  backlog: string;
  oldest: string;
  added: string;
  dispatched: string;
  /** Left out when the queue has no backlog: there is nothing waiting to be polled. */
  pollers: string | undefined;
};

/** The words for a poll that happened at `lastPollAt`, as of `now`. */
export function lastPollText(
  poll: PollerFacts | undefined,
  now: number,
): string | undefined {
  if (poll === undefined || poll.count === 0) return undefined;
  return poll.lastPollAt === undefined
    ? 'last poll not reported'
    : `last poll ${agoText(now - poll.lastPollAt)}`;
}

/**
 * The headline, the status word and the figures of the statistics section. `statistics` is
 * `undefined` when the server reported none; `poll` is `undefined` when the pollers could not be
 * read, and then the queue is never called stuck, because nothing says that no one polls it.
 */
export function statisticsFacts(
  statistics: Statistics | undefined,
  poll: PollerFacts | undefined,
  now: number,
): StatisticsFacts {
  const polled = lastPollText(poll, now);
  const pollers =
    poll === undefined
      ? 'Not read'
      : `${poll.count}${polled === undefined ? '' : `, ${polled}`}`;
  if (statistics === undefined)
    return {
      status: 'Not reported',
      headline: 'Backlog not reported',
      backlog: absent,
      oldest: absent,
      added: absent,
      dispatched: absent,
      pollers,
    };
  const waiting = statistics.approximateBacklogCount !== '0';
  const backlog = groupDigits(statistics.approximateBacklogCount);
  const status: QueueStatus = !waiting
    ? 'No backlog'
    : poll?.count === 0
      ? 'Stuck'
      : 'Backlog';
  const tasks = statistics.approximateBacklogCount === '1' ? 'task' : 'tasks';
  const headline =
    status === 'Stuck'
      ? `${backlog} ${tasks} waiting, no pollers`
      : status === 'Backlog'
        ? `${backlog} ${tasks} waiting`
        : poll === undefined
          ? 'No backlog'
          : `${poll.count} ${poll.count === 1 ? 'poller' : 'pollers'}${polled === undefined ? '' : `, ${polled}`}`;
  return {
    status,
    headline,
    backlog,
    oldest: waiting
      ? (ageText(statistics.approximateBacklogAge) ?? absent)
      : 'None waiting',
    added: rateText(statistics.tasksAddRate),
    dispatched: rateText(statistics.tasksDispatchRate),
    pollers: waiting ? pollers : undefined,
  };
}

export const statusTone = {
  Stuck: 'danger',
  Backlog: 'warning',
  'No backlog': 'online',
  'Not reported': 'pending',
} as const;

// What the page says about a standalone activity, derived from `standalone-activity.describe`
// alone. The gateway returns a few typed fields (status, run state, attempt) and the rest of what
// Temporal reported as an untyped `observation` record, so every read of it here tolerates a
// field that is missing, partial or of another type.
import { localTime } from '../../../lib/time.js';
import type { ActivityDescription, ActivityInfo } from '../operations.js';

type Record_ = Record<string, unknown>;
const asRecord = (value: unknown): Record_ | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : undefined;

/** A protobuf timestamp or duration, `{ seconds, nanos }`, in milliseconds; `undefined` when absent. */
export function wireMilliseconds(value: unknown): number | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const seconds = record.seconds === undefined ? 0 : Number(record.seconds);
  const nanos = typeof record.nanos === 'number' ? record.nanos : 0;
  return Number.isFinite(seconds)
    ? seconds * 1000 + nanos / 1_000_000
    : undefined;
}

/** A timestamp; the epoch is how an unset one reads, so it counts as absent. */
export function wireTimestamp(value: unknown): number | undefined {
  const milliseconds = wireMilliseconds(value);
  return milliseconds === undefined || milliseconds === 0
    ? undefined
    : milliseconds;
}

const trim = (value: number) => String(Math.round(value * 10) / 10);

/** `1.4 s`, `10 min`, `1 min 30 s`, `2 h 5 min`: the two largest units that are not zero. */
export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${trim(seconds)} s`;
  const whole = Math.round(seconds);
  const units: [number, string][] = [
    [Math.floor(whole / 86_400), 'd'],
    [Math.floor((whole % 86_400) / 3600), 'h'],
    [Math.floor((whole % 3600) / 60), 'min'],
    [whole % 60, 's'],
  ];
  return units
    .filter(([amount]) => amount > 0)
    .slice(0, 2)
    .map(([amount, unit]) => `${amount} ${unit}`)
    .join(' ');
}

const sameDay = (first: Date, second: Date) =>
  first.getFullYear() === second.getFullYear() &&
  first.getMonth() === second.getMonth() &&
  first.getDate() === second.getDate();

function dayLabel(date: Date, now: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** `9:34 PM` today, `Nov 29, 9:34 PM` another day this year, with the year in any other year. */
export function clockOrDate(milliseconds: number, now = Date.now()): string {
  const date = new Date(milliseconds);
  const today = new Date(now);
  return sameDay(date, today)
    ? localTime(milliseconds)
    : `${dayLabel(date, today)}, ${localTime(milliseconds)}`;
}

/** `Today at 9:31 PM`, or `Nov 19 at 9:31 PM` on another day. */
export function dayAndTime(milliseconds: number, now = Date.now()): string {
  const date = new Date(milliseconds);
  const today = new Date(now);
  return sameDay(date, today)
    ? `Today at ${localTime(milliseconds)}`
    : `${dayLabel(date, today)} at ${localTime(milliseconds)}`;
}

export type ActivityPhase =
  | 'waiting'
  | 'retrying'
  | 'running'
  | 'cancel-requested'
  | 'pause-requested'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'terminated'
  | 'timed-out'
  | 'unknown';

/** Where the activity is, from its status and, while it is open, its run state and attempt. */
export function activityPhase(info: ActivityInfo): ActivityPhase {
  switch (info.status) {
    case 'completed':
    case 'failed':
    case 'canceled':
    case 'terminated':
      return info.status;
    case 'timed-out':
      return 'timed-out';
    case 'paused':
      return 'paused';
    case 'running':
      switch (info.runState) {
        case 'paused':
          return 'paused';
        case 'pause-requested':
          return 'pause-requested';
        case 'cancel-requested':
          return 'cancel-requested';
        case 'scheduled':
          return info.attempt > 1 ? 'retrying' : 'waiting';
        default:
          return 'running';
      }
    default:
      return 'unknown';
  }
}

export const isOpen = (phase: ActivityPhase) =>
  phase === 'waiting' ||
  phase === 'retrying' ||
  phase === 'running' ||
  phase === 'cancel-requested' ||
  phase === 'pause-requested' ||
  phase === 'paused';

export const isClosed = (phase: ActivityPhase) =>
  phase === 'completed' ||
  phase === 'failed' ||
  phase === 'canceled' ||
  phase === 'terminated' ||
  phase === 'timed-out';

export type StatusLook = {
  word: string;
  dot: 'success' | 'danger' | 'warning' | 'info' | 'pending' | 'neutral';
};

export const phaseLooks: Record<ActivityPhase, StatusLook> = {
  waiting: { word: 'Scheduled', dot: 'pending' },
  retrying: { word: 'Retrying', dot: 'pending' },
  running: { word: 'Running', dot: 'info' },
  'cancel-requested': { word: 'Cancel requested', dot: 'warning' },
  'pause-requested': { word: 'Pause requested', dot: 'warning' },
  paused: { word: 'Paused', dot: 'neutral' },
  completed: { word: 'Completed', dot: 'success' },
  failed: { word: 'Failed', dot: 'danger' },
  canceled: { word: 'Canceled', dot: 'neutral' },
  terminated: { word: 'Terminated', dot: 'neutral' },
  'timed-out': { word: 'Timed out', dot: 'warning' },
  unknown: { word: 'Unknown', dot: 'neutral' },
};

/** The attempts the retry policy allows; `undefined` when there is no limit or it was not reported. */
export function maximumAttempts(observation: Record_): number | undefined {
  const policy = asRecord(observation.retryPolicy);
  const value = policy?.maximumAttempts;
  return typeof value === 'number' && value > 0 ? value : undefined;
}

/** `Attempt 3 of 5`, or `Attempt 3` when the policy sets no limit. */
export const attemptLabel = (attempt: number, maximum: number | undefined) =>
  maximum === undefined
    ? `Attempt ${attempt}`
    : `Attempt ${attempt} of ${maximum}`;

export type Headline = {
  value: string;
  dot: StatusLook['dot'];
  word: string;
  /** The last error, which the focal value carries as a caution. */
  caveat?: string;
};

const quoted = (message: string | undefined) =>
  message === undefined || message === ''
    ? undefined
    : `Last error: "${message}"`;

/** The one focal value of the page and the words around it. */
export function headline(
  description: ActivityDescription,
  now = Date.now(),
): Headline {
  const { info } = description;
  const observation = info.observation;
  const phase = activityPhase(info);
  const look = phaseLooks[phase];
  const maximum = maximumAttempts(observation);
  const attempt = attemptLabel(info.attempt, maximum);
  const lastError = quoted(description.lastFailure?.message);
  const closedAt = wireTimestamp(observation.closeTime);
  const duration = wireMilliseconds(observation.executionDuration);
  // The header's dot is the hollow ring of something waiting; the focal value's is amber, because a
  // retrying activity is the one open state that is going wrong.
  const base = {
    dot: phase === 'retrying' ? ('warning' as const) : look.dot,
    word: look.word,
  };
  // A closed activity's last error is already in its Attempts list and its Result card, so the
  // spotlight says it only while the activity is open and the error is the news.
  const withError =
    lastError === undefined || isClosed(phase) ? {} : { caveat: lastError };
  switch (phase) {
    case 'retrying': {
      const next = wireTimestamp(observation.nextAttemptScheduleTime);
      const value =
        next === undefined
          ? `${attempt} is waiting for a worker`
          : next > now
            ? `${attempt} starts at ${clockOrDate(next, now)}`
            : `${attempt} was due at ${clockOrDate(next, now)}`;
      return { ...base, value, ...withError };
    }
    case 'waiting':
      return {
        ...base,
        value: `${attempt} is waiting for a worker`,
        ...withError,
      };
    case 'running':
      return { ...base, value: `${attempt} is running`, ...withError };
    case 'cancel-requested':
      return {
        ...base,
        value: `Cancel requested during ${attempt.toLowerCase()}`,
        ...withError,
      };
    case 'pause-requested':
      return {
        ...base,
        value: `Pause requested during ${attempt.toLowerCase()}`,
        ...withError,
      };
    case 'paused':
      return {
        ...base,
        value: `Paused on ${attempt.toLowerCase()}`,
        ...withError,
      };
    case 'completed':
      return {
        ...base,
        value:
          duration !== undefined
            ? `Completed in ${formatDuration(duration)}`
            : closedAt !== undefined
              ? `Completed at ${clockOrDate(closedAt, now)}`
              : 'Completed',
      };
    case 'failed':
      return {
        ...base,
        value:
          info.attempt === 1
            ? 'Failed on the first attempt'
            : `Failed after ${info.attempt} attempts`,
        ...withError,
      };
    case 'timed-out':
      return {
        ...base,
        value:
          duration !== undefined
            ? `Timed out after ${formatDuration(duration)}`
            : 'Timed out',
        ...withError,
      };
    case 'canceled': {
      const reason = observation.canceledReason;
      return {
        ...base,
        value:
          closedAt !== undefined
            ? `Canceled at ${clockOrDate(closedAt, now)}`
            : 'Canceled',
        ...(typeof reason === 'string' && reason !== ''
          ? { caveat: `Reason: "${reason}"` }
          : {}),
      };
    }
    case 'terminated':
      return {
        ...base,
        value:
          closedAt !== undefined
            ? `Terminated at ${clockOrDate(closedAt, now)}`
            : 'Terminated',
        ...withError,
      };
    default:
      return { ...base, value: 'Temporal did not report a status' };
  }
}

/** How many attempts have been used: the current one counts once it has started. */
export function attemptsUsed(info: ActivityInfo): number {
  const phase = activityPhase(info);
  const used =
    phase === 'retrying' || phase === 'waiting'
      ? info.attempt - 1
      : info.attempt;
  return Math.max(0, used);
}

const doubling = (coefficient: number) =>
  coefficient === 2 ? 'doubling' : `growing by ${coefficient}×`;

/** `Up to 5 attempts, backoff doubling from 1 s`; `undefined` when no policy was reported. */
export function retryPolicySentence(observation: Record_): string | undefined {
  const policy = asRecord(observation.retryPolicy);
  if (policy === undefined) return undefined;
  const maximum = maximumAttempts(observation);
  const initial = wireMilliseconds(policy.initialInterval);
  const coefficient =
    typeof policy.backoffCoefficient === 'number'
      ? policy.backoffCoefficient
      : undefined;
  const longest = wireMilliseconds(policy.maximumInterval);
  const parts = [
    maximum === undefined ? 'No attempt limit' : `Up to ${maximum} attempts`,
  ];
  if (initial !== undefined && initial > 0) {
    parts.push(
      coefficient !== undefined && coefficient > 1
        ? `backoff ${doubling(coefficient)} from ${formatDuration(initial)}`
        : `${formatDuration(initial)} between attempts`,
    );
  }
  // The server's own default is a hundred times the first interval, so only another cap is news.
  if (
    longest !== undefined &&
    longest > 0 &&
    (initial === undefined || longest !== initial * 100)
  )
    parts.push(`at most ${formatDuration(longest)} apart`);
  return parts.join(', ');
}

export type Timeout = { term: string; value: string };

/** The timeouts the activity reports, each only when it is set. */
export function timeouts(observation: Record_): Timeout[] {
  const fields: [string, string][] = [
    ['scheduleToCloseTimeout', 'Schedule-to-close timeout'],
    ['startToCloseTimeout', 'Start-to-close timeout'],
    ['scheduleToStartTimeout', 'Schedule-to-start timeout'],
    ['heartbeatTimeout', 'Heartbeat timeout'],
  ];
  return fields.flatMap(([key, term]) => {
    const milliseconds = wireMilliseconds(observation[key]);
    return milliseconds === undefined || milliseconds <= 0
      ? []
      : [{ term, value: formatDuration(milliseconds) }];
  });
}

export const activityTypeName = (observation: Record_): string | undefined => {
  const type = asRecord(observation.activityType);
  return typeof type?.name === 'string' && type.name !== ''
    ? type.name
    : undefined;
};

export const taskQueueName = (observation: Record_): string | undefined =>
  typeof observation.taskQueue === 'string' && observation.taskQueue !== ''
    ? observation.taskQueue
    : undefined;

export type AttemptEntry = {
  id: string;
  at: number;
  /** The attempt number this entry is about. */
  attempt: number;
  title: string;
  tone: 'error' | 'info' | 'success';
};

/**
 * The attempts Temporal still reports. Temporal keeps the last failed attempt and the last attempt
 * to start, not one record per attempt, so earlier failures are not listed. Newest first.
 */
export function attemptEntries(
  description: ActivityDescription,
): AttemptEntry[] {
  const { info } = description;
  const observation = info.observation;
  const phase = activityPhase(info);
  const entries: AttemptEntry[] = [];
  const failedAt = wireTimestamp(observation.lastAttemptCompleteTime);
  const failure = description.lastFailure;
  if (failure !== undefined && failedAt !== undefined) {
    // The kept failure is the last attempt's own only when that attempt failed; while the activity
    // is open or once it completed, the current attempt is not the one that failed.
    const failed =
      isOpen(phase) || phase === 'completed' ? info.attempt - 1 : info.attempt;
    entries.push({
      id: 'failed',
      at: failedAt,
      attempt: Math.max(1, failed),
      title: `Attempt ${Math.max(1, failed)} failed${failure.message ? `: ${failure.message}` : ''}`,
      tone: 'error',
    });
  }
  const startedAt = wireTimestamp(observation.lastStartedTime);
  if (
    startedAt !== undefined &&
    (phase === 'running' ||
      phase === 'cancel-requested' ||
      phase === 'pause-requested')
  ) {
    entries.push({
      id: 'started',
      at: startedAt,
      attempt: info.attempt,
      title: `Attempt ${info.attempt} started`,
      tone: 'info',
    });
  }
  return entries.sort((first, second) => second.at - first.at);
}

/** The start of the activity: when it was scheduled. */
export const scheduledAt = (observation: Record_) =>
  wireTimestamp(observation.scheduleTime);

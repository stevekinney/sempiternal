// Turns the raw answers of the reads behind Attention into findings. Pure, so each rule has a
// unit test: what counts as a queue with no pollers, as a failing schedule, as a ramp.

import type { PreciseTime } from './time-text.js';
import { preciseTimeMilliseconds } from './time-text.js';
import type {
  BatchFinding,
  QueueFinding,
  RampFinding,
  ScheduleFinding,
} from './attention-model.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function timeOf(value: unknown): number | undefined {
  if (!isRecord(value)) return undefined;
  const { seconds, nanos } = value;
  if (typeof seconds !== 'string' && typeof seconds !== 'number')
    return undefined;
  const milliseconds = preciseTimeMilliseconds({
    seconds: String(seconds),
    nanos: typeof nanos === 'number' ? nanos : 0,
  });
  return Number.isFinite(milliseconds) ? milliseconds : undefined;
}

/** The distinct Task Queues the open runs of a Visibility page sit on, in the order first seen. */
export function queuesOfRuns(
  entries: readonly { observation: unknown }[],
): string[] {
  const names: string[] = [];
  for (const { observation } of entries) {
    if (!isRecord(observation)) continue;
    const { taskQueue } = observation;
    if (
      typeof taskQueue === 'string' &&
      taskQueue !== '' &&
      !names.includes(taskQueue)
    )
      names.push(taskQueue);
  }
  return names;
}

/** A queue is stuck when work is waiting and nothing is asking for it. */
export function queueFinding(
  queue: string,
  reading: {
    pollers: number;
    backlog: number;
    backlogAge?: PreciseTime | undefined;
  },
): QueueFinding | undefined {
  if (reading.pollers > 0 || reading.backlog <= 0) return undefined;
  return {
    queue,
    taskType: 'workflow',
    backlog: reading.backlog,
    ...(reading.backlogAge === undefined
      ? {}
      : {
          backlogAgeMilliseconds: preciseTimeMilliseconds(reading.backlogAge),
        }),
  };
}

/** One run a schedule started, as the schedule's own listing records it. */
export type ScheduleStartedRun = { startedAt?: number; statusCode?: number };

/**
 * The runs a schedule listing entry names as its recent actions, newest first, with the status
 * Temporal recorded for each. The listing orders them oldest first, so a missing time keeps that
 * order reversed.
 */
export function recentScheduleRuns(observation: unknown): ScheduleStartedRun[] {
  if (!isRecord(observation) || !isRecord(observation.info)) return [];
  const actions = observation.info.recentActions;
  if (!Array.isArray(actions)) return [];
  const runs: (ScheduleStartedRun & { order: number })[] = [];
  actions.forEach((action, order) => {
    if (!isRecord(action)) return;
    const startedAt = timeOf(action.actualTime) ?? timeOf(action.scheduleTime);
    const { startWorkflowStatus } = action;
    runs.push({
      order,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(typeof startWorkflowStatus === 'number'
        ? { statusCode: startWorkflowStatus }
        : {}),
    });
  });
  return runs
    .sort((a, b) =>
      a.startedAt !== undefined && b.startedAt !== undefined
        ? b.startedAt - a.startedAt
        : b.order - a.order,
    )
    .map(({ order: _order, ...run }) => run);
}

/** Temporal's workflow status codes for a run that ended without completing: Failed and Timed out. */
export const endedBadlyCodes: readonly number[] = [3, 7];

/** The schedule is failing when each of its last two runs ended badly. One run is not a pattern. */
export function scheduleFinding(
  scheduleId: string,
  runs: readonly ScheduleStartedRun[],
): ScheduleFinding | undefined {
  const lastTwo = runs.slice(0, 2);
  if (lastTwo.length < 2) return undefined;
  if (
    !lastTwo.every(
      (run) =>
        run.statusCode !== undefined &&
        endedBadlyCodes.includes(run.statusCode),
    )
  )
    return undefined;
  const startedAt = lastTwo[0]?.startedAt;
  return {
    scheduleId,
    ...(startedAt === undefined ? {} : { lastActionAt: startedAt }),
  };
}

type Target =
  | { type: 'unversioned' }
  | { type: 'legacy-version'; version: string }
  | { type: 'version'; deployment: string; buildId: string };

const targetWords = (target: Target) =>
  target.type === 'version'
    ? target.buildId
    : target.type === 'legacy-version'
      ? target.version
      : 'the unversioned workers';

/** A deployment that is routing part of its traffic to a ramping build, which waits on someone to promote it. */
export function rampFinding(entry: {
  name: string;
  routing: {
    ramp:
      | { type: 'inactive' }
      | { type: 'active'; target: Target; percentage: number };
    updatedAt?: PreciseTime;
  };
}): RampFinding | undefined {
  if (entry.routing.ramp.type !== 'active') return undefined;
  return {
    deployment: entry.name,
    target: targetWords(entry.routing.ramp.target),
    ...(entry.routing.ramp.target.type === 'version'
      ? { buildId: entry.routing.ramp.target.buildId }
      : {}),
    percentage: entry.routing.ramp.percentage,
    ...(entry.routing.updatedAt === undefined
      ? {}
      : { updatedAt: preciseTimeMilliseconds(entry.routing.updatedAt) }),
  };
}

/** The progress of a running batch, from `batch.describe`'s operation counts. Handled operations are completed plus failed. */
export function batchFinding(
  summary: { jobId: string; startedAt?: PreciseTime },
  progress?: { complete: string; failed?: string; total: string },
): BatchFinding {
  const done =
    progress === undefined
      ? undefined
      : Number(progress.complete) + Number(progress.failed ?? 0);
  const total = progress === undefined ? undefined : Number(progress.total);
  return {
    jobId: summary.jobId,
    ...(done === undefined ||
    total === undefined ||
    Number.isNaN(done) ||
    Number.isNaN(total)
      ? {}
      : { done, total }),
    ...(summary.startedAt === undefined
      ? {}
      : { startedAt: preciseTimeMilliseconds(summary.startedAt) }),
  };
}

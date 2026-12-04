// What a schedule's own answers say, read defensively. `schedule.list` and `schedule.describe`
// carry typed fields for the few things the gateway names, and the rest (the spec, the action it
// starts, the time it was last changed) only in the raw `observation`, so those are read from it
// here and left out when Temporal did not send them. Nothing is guessed: a missing fact is
// `undefined` and the page says so or draws nothing.

import type { ScheduleDescription, ScheduleSummary } from '../operations.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A Temporal timestamp or duration (`{ seconds, nanos }`) as milliseconds. */
export function millisecondsOf(value: unknown): number | undefined {
  if (!isRecord(value)) return undefined;
  const { seconds, nanos } = value;
  if (typeof seconds !== 'string' && typeof seconds !== 'number')
    return undefined;
  const total =
    Number(seconds) * 1000 + (typeof nanos === 'number' ? nanos / 1e6 : 0);
  return Number.isFinite(total) ? total : undefined;
}

const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const two = (value: number) => String(value).padStart(2, '0');

/** `Nov 19, 02:00 UTC`, from a time in milliseconds. One format for every time on the page. */
export function utcStamp(milliseconds: number, zone = true): string {
  const date = new Date(milliseconds);
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}${zone ? ' UTC' : ''}`;
}

/** `21:42`, the 24-hour clock the page's other times use. */
export const utcClock = (milliseconds: number) =>
  `${two(new Date(milliseconds).getUTCHours())}:${two(new Date(milliseconds).getUTCMinutes())}`;

/** The workflow status names the gateway gives, as the words the page shows. */
const statusWords: Readonly<Record<string, string>> = {
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  canceled: 'Canceled',
  terminated: 'Terminated',
  'continued-as-new': 'Continued as new',
  'timed-out': 'Timed out',
  paused: 'Paused',
};
/** Temporal's numeric workflow status, in the order of `workflow-status` in the gateway. */
const statusByCode = [
  undefined,
  'running',
  'completed',
  'failed',
  'canceled',
  'terminated',
  'continued-as-new',
  'timed-out',
  'paused',
];
const endedBadly = new Set(['failed', 'timed-out']);

export const resultWord = (name: string | undefined) =>
  name === undefined ? undefined : statusWords[name];

export type ScheduleRun = {
  workflowId: string;
  runId: string;
  /** When the run started, or was due when Temporal gives no start, in milliseconds. */
  at: number | undefined;
  /** When the schedule meant it to start. A backfilled run's is inside the backfill's window. */
  due: number | undefined;
  result: string | undefined;
  failed: boolean;
};

function rawRun(action: unknown): ScheduleRun | undefined {
  if (!isRecord(action)) return undefined;
  const at =
    millisecondsOf(action.actualTime) ?? millisecondsOf(action.scheduleTime);
  const execution = action.startWorkflowResult;
  const code = action.startWorkflowStatus;
  const name =
    typeof code === 'number'
      ? statusByCode[code]
      : typeof code === 'string'
        ? code
            .toLowerCase()
            .replace(/^workflow_execution_status_/, '')
            .replace(/_/g, '-')
        : undefined;
  return {
    due: millisecondsOf(action.scheduleTime),
    workflowId:
      isRecord(execution) && typeof execution.workflowId === 'string'
        ? execution.workflowId
        : '',
    runId:
      isRecord(execution) && typeof execution.runId === 'string'
        ? execution.runId
        : '',
    at,
    result: resultWord(name),
    failed: name !== undefined && endedBadly.has(name),
  };
}

const newestFirst = (runs: ScheduleRun[]) =>
  [...runs].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));

/** The runs a schedule's listing entry names as its recent actions, newest first. */
export function listedRuns(entry: ScheduleSummary): ScheduleRun[] {
  const info = isRecord(entry.observation) ? entry.observation.info : undefined;
  const actions = isRecord(info) ? info.recentActions : undefined;
  if (!Array.isArray(actions)) return [];
  return newestFirst(
    actions.flatMap((action) => {
      const run = rawRun(action);
      return run === undefined ? [] : [run];
    }),
  );
}

/** The runs a described schedule started, newest first. */
export function describedRuns(description: ScheduleDescription): ScheduleRun[] {
  return newestFirst(
    description.info.recentActions.flatMap((action) => {
      if (action.type !== 'workflow') return [];
      const at =
        millisecondsOf(action.actualTime) ??
        millisecondsOf(action.scheduleTime);
      return [
        {
          workflowId: action.execution.workflowId,
          runId: action.execution.runId,
          at,
          due: millisecondsOf(action.scheduleTime),
          result: resultWord(action.status),
          failed: endedBadly.has(action.status),
        },
      ];
    }),
  );
}

// Overlapping runs can still be open between finished ones. Unknown outcomes stay in the list
// because they break the evidence for a streak.
const withoutOpenRuns = (runs: readonly ScheduleRun[]) =>
  runs.filter((run) => run.result !== 'Running' && run.result !== 'Paused');

/** How many of the newest finished runs, in a row, ended badly. */
export function failedStreak(runs: readonly ScheduleRun[]): number {
  let count = 0;
  for (const run of withoutOpenRuns(runs)) {
    if (!run.failed) break;
    count += 1;
  }
  return count;
}

const durationWords = (milliseconds: number): string => {
  const seconds = Math.round(milliseconds / 1000);
  const units: [number, string][] = [
    [86_400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];
  for (const [size, word] of units) {
    if (seconds >= size && seconds % size === 0) {
      const count = seconds / size;
      return count === 1 ? word : `${count} ${word}s`;
    }
  }
  return `${seconds} seconds`;
};

type Range = { start: number; end: number; step: number };
function rangesOf(value: unknown): Range[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const start = typeof entry.start === 'number' ? entry.start : 0;
    const end =
      typeof entry.end === 'number' && entry.end > 0 ? entry.end : start;
    const step =
      typeof entry.step === 'number' && entry.step > 1 ? entry.step : 1;
    return [{ start, end: Math.max(start, end), step }];
  });
}
const single = (ranges: Range[]): number | undefined => {
  const [only] = ranges;
  return ranges.length === 1 &&
    only &&
    only.start === only.end &&
    only.step === 1
    ? only.start
    : undefined;
};
const wide = (ranges: Range[], first: number, last: number) =>
  ranges.length === 0 ||
  (ranges.length === 1 &&
    ranges[0]?.start === first &&
    ranges[0]?.end === last);

/**
 * When a schedule starts, in a few words: an interval, a cron expression, or a calendar that is
 * a single time of day. A calendar this does not recognise is called a calendar, never described
 * wrongly.
 */
export function whenText(spec: unknown, timezone?: string): string {
  if (!isRecord(spec)) return 'Not reported';
  const zone =
    timezone !== undefined && timezone !== '' && timezone !== 'UTC'
      ? ` (${timezone})`
      : '';
  const intervals = Array.isArray(spec.interval) ? spec.interval : [];
  const first = intervals[0];
  if (isRecord(first)) {
    const every = millisecondsOf(first.interval);
    if (every !== undefined && every > 0)
      return `Every ${durationWords(every)}${intervals.length > 1 ? ` and ${intervals.length - 1} more` : ''}`;
  }
  const cron = Array.isArray(spec.cronString) ? spec.cronString : [];
  if (typeof cron[0] === 'string' && cron[0] !== '')
    return `Cron ${cron[0]}${zone}`;
  const calendars = Array.isArray(spec.structuredCalendar)
    ? spec.structuredCalendar
    : [];
  const calendar = calendars[0];
  if (isRecord(calendar) && calendars.length === 1) {
    const minute = single(rangesOf(calendar.minute));
    const hour = single(rangesOf(calendar.hour));
    const everyDay =
      wide(rangesOf(calendar.dayOfMonth), 1, 31) &&
      wide(rangesOf(calendar.month), 1, 12) &&
      wide(rangesOf(calendar.dayOfWeek), 0, 6);
    const dayOfMonth = single(rangesOf(calendar.dayOfMonth));
    const monthRanges = rangesOf(calendar.month);
    const months = monthRanges.map((range) =>
      range.start === range.end && range.step === 1 ? range.start : -1,
    );
    const quarterly =
      months.length === 4 &&
      months.every((month, index) => month === 1 + index * 3);
    if (
      dayOfMonth !== undefined &&
      hour !== undefined &&
      wide(rangesOf(calendar.dayOfWeek), 0, 6) &&
      (quarterly || wide(monthRanges, 1, 12))
    )
      return `${quarterly ? 'Quarterly' : 'Monthly'} on day ${dayOfMonth} at ${two(hour)}:${two(minute ?? 0)}${zone === '' ? ' UTC' : zone}`;
    if (everyDay && hour !== undefined)
      return `Daily at ${two(hour)}:${two(minute ?? 0)}${zone === '' ? ' UTC' : zone}`;
    if (
      everyDay &&
      minute !== undefined &&
      wide(rangesOf(calendar.hour), 0, 23)
    )
      return `Hourly at :${two(minute)}${zone}`;
  }
  return calendars.length > 0 ? `On a calendar${zone}` : 'Not reported';
}

export type ScheduleState = 'Active' | 'Paused';

/** The list's State column says Failing for an active schedule whose newest run ended badly, the word its own page's badge says. */
export type ListedSchedule = {
  scheduleId: string;
  state: ScheduleState | 'Failing';
  when: string;
  lastResult: string | undefined;
  nextAt: number | undefined;
};

/** One row of the list, from the listing entry alone: no read per schedule. */
export function listedFacts(entry: ScheduleSummary): ListedSchedule {
  const info = isRecord(entry.observation) ? entry.observation.info : undefined;
  const spec = isRecord(info) ? info.spec : undefined;
  const runs = listedRuns(entry);
  const future =
    isRecord(info) && Array.isArray(info.futureActionTimes)
      ? millisecondsOf(info.futureActionTimes[0])
      : undefined;
  return {
    scheduleId: entry.scheduleId,
    state: entry.paused
      ? 'Paused'
      : withoutOpenRuns(runs)[0]?.failed === true
        ? 'Failing'
        : 'Active',
    when: whenText(
      spec,
      isRecord(spec) && typeof spec.timezoneName === 'string'
        ? spec.timezoneName
        : undefined,
    ),
    lastResult: runs[0]?.result,
    nextAt: entry.paused ? undefined : future,
  };
}

const overlapWords: Readonly<Record<string, string>> = {
  skip: 'Skip',
  'buffer-one': 'Buffer one',
  'buffer-all': 'Buffer all',
  'cancel-other': 'Cancel other',
  'terminate-other': 'Terminate other',
  'allow-all': 'Allow all',
};
export const overlapWord = (name: string) => overlapWords[name] ?? 'Skip';

export type DescribedSchedule = {
  paused: boolean;
  state: ScheduleState;
  whenText: string;
  workflowType: string | undefined;
  taskQueue: string | undefined;
  overlap: string;
  overlapName: string;
  changedAt: number | undefined;
  notes: string;
  /** Runs it started, newest first. */
  runs: ScheduleRun[];
  failedStreak: number;
  /** The time Temporal reports for the next run, which the page replaces with matching times when it has them. */
  reportedNext: number[];
  /** Workflows it started that are still open. */
  openRuns: number;
};

export function describedFacts(
  description: ScheduleDescription,
): DescribedSchedule {
  const observation = isRecord(description.observation)
    ? description.observation
    : {};
  const schedule = isRecord(observation.schedule) ? observation.schedule : {};
  const spec = isRecord(schedule.spec) ? schedule.spec : undefined;
  const action = isRecord(schedule.action) ? schedule.action : {};
  const start = isRecord(action.startWorkflow) ? action.startWorkflow : {};
  const type = isRecord(start.workflowType)
    ? start.workflowType.name
    : undefined;
  const queue = isRecord(start.taskQueue) ? start.taskQueue.name : undefined;
  const runs = describedRuns(description);
  const streak = failedStreak(runs);
  const paused = description.schedule.state.paused;
  return {
    paused,
    state: paused ? 'Paused' : 'Active',
    whenText: whenText(spec, description.schedule.spec.timezoneName),
    workflowType: typeof type === 'string' && type !== '' ? type : undefined,
    taskQueue: typeof queue === 'string' && queue !== '' ? queue : undefined,
    overlap: overlapWord(description.schedule.policies.overlapPolicy),
    overlapName: description.schedule.policies.overlapPolicy,
    changedAt: millisecondsOf(observation.updateTime),
    notes: description.schedule.state.notes,
    runs,
    failedStreak: streak,
    reportedNext: description.info.futureActionTimes.flatMap((time) => {
      const value = millisecondsOf(time);
      return value === undefined ? [] : [value];
    }),
    openRuns: description.info.runningWorkflows.length,
  };
}

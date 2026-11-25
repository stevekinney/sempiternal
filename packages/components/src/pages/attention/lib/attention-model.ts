import type { StatusTextSegment } from '../../../components/status-text.svelte';
import { localTime } from '../../../lib/time.js';
import { ageText } from './time-text.js';

/** The five things Attention counts, each computed from its own reads. */
export type AttentionKind =
  | 'failed-runs'
  | 'stuck-queues'
  | 'failing-schedules'
  | 'ramping-deployments'
  | 'running-batches';

export const attentionKinds: readonly AttentionKind[] = [
  'failed-runs',
  'stuck-queues',
  'failing-schedules',
  'ramping-deployments',
  'running-batches',
];

/** Where a row leads. The page turns it into an href only when the host links the destination. */
export type AttentionTarget =
  | { page: 'executions'; view: string; query: string }
  | { page: 'task-queue'; taskQueue: string; taskType: string }
  | { page: 'schedules'; scheduleId?: string }
  | { page: 'deployments'; deploymentName?: string; buildId?: string }
  | { page: 'deployment-list' }
  | { page: 'batches'; jobId?: string };

export type AttentionTone = 'danger' | 'warning' | 'info' | 'pending';

export type AttentionRow = {
  kind: AttentionKind;
  /** How many things the row counts. A row with none is not drawn. */
  count: number;
  title: StatusTextSegment[];
  tone: AttentionTone;
  toneLabel: string;
  trailing: string;
  target: AttentionTarget;
};

/** Runs that started in the last day and failed, and the day before that, from two `workflow.count` reads. */
export type FailedRunCounts = { current: number; previous: number };
export type QueueFinding = {
  queue: string;
  /** The kind of task the finding is about, which the Task Queue page needs to open the right view. */
  taskType: string;
  backlog: number;
  /** How long the oldest waiting task has waited, from the queue's own statistics. */
  backlogAgeMilliseconds?: number;
};
export type ScheduleFinding = {
  scheduleId: string;
  /** When the most recent of its failed runs was started, in milliseconds. */
  lastActionAt?: number;
};
export type RampFinding = {
  deployment: string;
  target: string;
  /** The build the ramp targets, when it is a deployment version (the detail page needs one). */
  buildId?: string;
  percentage: number;
  /** When routing last changed, in milliseconds. */
  updatedAt?: number;
};
export type BatchFinding = {
  jobId: string;
  done?: number;
  total?: number;
  startedAt?: number;
};

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;
const grouped = (value: number) => value.toLocaleString('en-US');

/** The one-day window the built-in `recent-failures` view uses, which the failed-runs count matches. */
export const failedRunWindowSeconds = 86_400;
export const recentFailuresView = 'recent-failures';
/** The views the gateway always lists when a views directory is configured, and that nobody may change. */
export const builtInViewNames: readonly string[] = [
  'recent-failures',
  'task-issues',
];

const quoted = (milliseconds: number) =>
  `"${new Date(milliseconds).toISOString().replace('.000Z', 'Z')}"`;

/** The query of the failed-runs count and, with no views directory, the plain query the row links to. */
export function failedRunsQuery(since: number, until?: number): string {
  const lower = `ExecutionStatus = "Failed" AND StartTime > ${quoted(since)}`;
  return until === undefined
    ? lower
    : `${lower} AND StartTime <= ${quoted(until)}`;
}

/** The two windows the failed-runs row compares: the last day, and the day before it. */
export function failedRunWindows(now: number) {
  const day = failedRunWindowSeconds * 1000;
  return {
    current: failedRunsQuery(now - day),
    previous: failedRunsQuery(now - 2 * day, now - day),
  };
}

function comparison(current: number, previous: number): string {
  if (current === previous) return 'The same as the day before';
  return `${current > previous ? 'Up' : 'Down'} from ${grouped(previous)} the day before`;
}

/**
 * Builds the rows that have something to say. Every number comes from the reads passed in, so a
 * changed count changes the row. `readAt` is when the Visibility count arrived, which is the only
 * age a count carries; the other rows take theirs from times inside their own responses.
 */
export function attentionRows(input: {
  failedRuns?: FailedRunCounts;
  failedRunsReadAt?: number;
  queues?: QueueFinding[];
  schedules?: ScheduleFinding[];
  deployments?: RampFinding[];
  batches?: BatchFinding[];
  now: number;
}): AttentionRow[] {
  const rows: AttentionRow[] = [];
  const { failedRuns, queues, schedules, deployments, batches, now } = input;

  if (failedRuns !== undefined && failedRuns.current > 0) {
    rows.push({
      kind: 'failed-runs',
      count: failedRuns.current,
      title: [
        `${grouped(failedRuns.current)} ${plural(failedRuns.current, 'run', 'runs')} `,
        { status: 'Failed' },
        ' in the last day',
      ],
      tone: 'danger',
      toneLabel: comparison(failedRuns.current, failedRuns.previous),
      trailing: `Visibility, ${ageText(now - (input.failedRunsReadAt ?? now)).toLowerCase()}`,
      target: {
        page: 'executions',
        view: recentFailuresView,
        query: failedRunsQuery(now - failedRunWindowSeconds * 1000),
      },
    });
  }

  if (queues !== undefined && queues.length > 0) {
    const waiting = queues.reduce((sum, item) => sum + item.backlog, 0);
    const [first] = queues;
    const worst = [...queues].sort((a, b) => b.backlog - a.backlog)[0];
    const oldest = queues
      .map((item) => item.backlogAgeMilliseconds)
      .filter((value): value is number => value !== undefined)
      .sort((a, b) => b - a)[0];
    rows.push({
      kind: 'stuck-queues',
      count: queues.length,
      title:
        queues.length === 1
          ? [
              'Task queue ',
              { code: first?.queue ?? '' },
              ' has a backlog and no pollers',
            ]
          : [`${queues.length} task queues have a backlog and no pollers`],
      tone: 'danger',
      toneLabel:
        queues.length === 1
          ? `${grouped(waiting)} waiting`
          : `${grouped(waiting)} waiting in all`,
      trailing:
        oldest === undefined
          ? 'Now'
          : `Oldest ${ageText(oldest).toLowerCase()}`,
      target: {
        page: 'task-queue',
        taskQueue: worst?.queue ?? '',
        taskType: worst?.taskType ?? 'workflow',
      },
    });
  }

  if (schedules !== undefined && schedules.length > 0) {
    const latest = schedules
      .map((item) => item.lastActionAt)
      .filter((value): value is number => value !== undefined)
      .sort((a, b) => b - a)[0];
    const [first] = schedules;
    rows.push({
      kind: 'failing-schedules',
      count: schedules.length,
      title:
        schedules.length === 1
          ? [
              'Schedule ',
              { code: first?.scheduleId ?? '' },
              ': its last 2 runs ',
              { status: 'Failed' },
            ]
          : [
              `${schedules.length} schedules: their last 2 runs `,
              { status: 'Failed' },
            ],
      tone: 'warning',
      toneLabel: 'Failing',
      trailing: latest === undefined ? '' : localTime(latest),
      target:
        schedules.length === 1
          ? { page: 'schedules', scheduleId: first?.scheduleId ?? '' }
          : { page: 'schedules' },
    });
  }

  if (deployments !== undefined && deployments.length > 0) {
    const [first] = deployments;
    const updated = first?.updatedAt;
    rows.push({
      kind: 'ramping-deployments',
      count: deployments.length,
      title:
        deployments.length === 1
          ? [
              'Deployment ',
              { code: first?.deployment ?? '' },
              ' is ramping ',
              { code: first?.target ?? '' },
              ` to ${first?.percentage ?? 0}%`,
            ]
          : [`${deployments.length} deployments are ramping a new build`],
      tone: 'info',
      toneLabel: 'Waiting on you to promote',
      trailing:
        deployments.length === 1 && updated !== undefined
          ? ageText(now - updated)
          : '',
      target:
        deployments.length === 1 && first?.buildId !== undefined
          ? {
              page: 'deployments',
              deploymentName: first.deployment,
              buildId: first.buildId,
            }
          : { page: 'deployment-list' },
    });
  }

  if (batches !== undefined && batches.length > 0) {
    const [first] = batches;
    const started = first?.startedAt;
    rows.push({
      kind: 'running-batches',
      count: batches.length,
      title:
        batches.length === 1
          ? [
              'Batch ',
              { code: first?.jobId ?? '' },
              ' is ',
              { status: 'Running' },
            ]
          : [`${batches.length} batches are `, { status: 'Running' }],
      tone: 'pending',
      toneLabel:
        batches.length === 1 &&
        first?.done !== undefined &&
        first.total !== undefined
          ? `${grouped(first.done)} of ${grouped(first.total)}`
          : 'In progress',
      trailing:
        batches.length === 1 && started !== undefined
          ? ageText(now - started)
          : '',
      target:
        batches.length === 1
          ? { page: 'batches', jobId: first?.jobId ?? '' }
          : { page: 'batches' },
    });
  }

  return rows;
}

/** The headline over the list: how many kinds of thing need attention. */
export function attentionHeadline(rows: readonly AttentionRow[]): string {
  return `${rows.length} ${plural(rows.length, 'thing needs', 'things need')} you`;
}

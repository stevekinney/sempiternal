// What the deployment pages say about a deployment and its versions, from what
// `deployment.describe` and `deployment.describe-version` returned. A fact the server did not
// report is said so and never drawn as zero.
import { preciseMilliseconds } from '../../../lib/worker-facts.js';
import type { DeploymentDescription, VersionSummary } from '../operations.js';

/** The word each version status reads as. */
const statusWords: Readonly<Record<string, string>> = {
  current: 'Current',
  ramping: 'Ramping',
  draining: 'Draining',
  drained: 'Drained',
  inactive: 'Inactive',
  created: 'Created',
  unspecified: 'Unknown',
};

export type VersionRow = {
  id: string;
  build: string;
  /** The status as the server names it: `ramping`, `current`, `draining`, `drained`, `inactive`... */
  statusName: string;
  status: string;
  /** The share of new runs the version takes, when it takes any: `Ramping` and `Current` only. */
  share: number | undefined;
  /** When the version stopped being pinned to, when the server says it drained. */
  drainedAt: number | undefined;
  createdAt: number | undefined;
};

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** A wire timestamp as milliseconds: `{ seconds, nanos }`, or an ISO string. */
function wireTime(value: unknown): number | undefined {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  const raw = record(value);
  if (raw === undefined || raw.seconds === undefined) return undefined;
  const seconds = Number(raw.seconds);
  return Number.isFinite(seconds)
    ? preciseMilliseconds({
        seconds: String(Math.trunc(seconds)),
        nanos: typeof raw.nanos === 'number' ? raw.nanos : 0,
      })
    : undefined;
}

/** When each build was created, read from the description's raw version summaries. */
function createdTimes(description: DeploymentDescription) {
  const info = record(description.observation.workerDeploymentInfo);
  const summaries = Array.isArray(info?.versionSummaries)
    ? (info.versionSummaries as unknown[])
    : [];
  const times = new Map<string, number>();
  for (const entry of summaries) {
    const summary = record(entry);
    const build = record(summary?.deploymentVersion)?.buildId;
    const created = wireTime(summary?.createTime);
    if (typeof build === 'string' && created !== undefined)
      times.set(build, created);
  }
  return times;
}

/** The share of new runs one version takes under the routing configuration. */
export function shareOf(
  summary: Pick<VersionSummary, 'status' | 'deploymentVersion'>,
  routing: DeploymentDescription['routing'],
): number | undefined {
  const ramp = routing.ramp.type === 'active' ? routing.ramp.percentage : 0;
  if (summary.status === 'ramping') {
    return routing.ramp.type === 'active' &&
      routing.ramp.target.type === 'version' &&
      routing.ramp.target.buildId === summary.deploymentVersion.buildId
      ? ramp
      : 0;
  }
  return summary.status === 'current' ? 100 - ramp : undefined;
}

/** The versions of a deployment, newest first where the server says when each was created. */
export function versionRows(description: DeploymentDescription): VersionRow[] {
  const created = createdTimes(description);
  const rows = description.workerDeploymentInfo.versionSummaries.map(
    (summary, index) => ({
      index,
      row: {
        id: summary.deploymentVersion.buildId,
        build: summary.deploymentVersion.buildId,
        statusName: summary.status,
        status: statusWords[summary.status] ?? 'Unknown',
        share: shareOf(summary, description.routing),
        drainedAt:
          summary.status === 'drained' &&
          summary.drainage.type === 'observed' &&
          summary.drainage.lastChanged !== undefined
            ? preciseMilliseconds(summary.drainage.lastChanged)
            : undefined,
        createdAt: created.get(summary.deploymentVersion.buildId),
      } satisfies VersionRow,
    }),
  );
  return rows
    .sort(
      (a, b) =>
        (b.row.createdAt ?? Number.NEGATIVE_INFINITY) -
          (a.row.createdAt ?? Number.NEGATIVE_INFINITY) || a.index - b.index,
    )
    .map(({ row }) => row);
}

/**
 * The version the page is about: the build its address names, or, when the deployment has no such
 * build, the version that is ramping, or else the first. A deployment with no versions has none.
 */
export function focusOf(
  rows: readonly VersionRow[],
  build: string,
): { row: VersionRow; named: boolean } | undefined {
  const named = rows.find((row) => row.build === build);
  if (named !== undefined) return { row: named, named: true };
  const fallback =
    rows.find((row) => row.statusName === 'ramping') ?? rows.at(0);
  return fallback === undefined ? undefined : { row: fallback, named: false };
}

/**
 * The rollout's six steps, in order. Promote is drawn and not offered here. Create's description
 * names the build, which the page draws in monospace, so the page supplies it.
 */
export const rolloutSteps = <Registered>(registered: Registered) => [
  { id: 'create', label: 'Create version', description: registered },
  { id: 'ramp', label: 'Ramp', description: 'Send a share of new runs to it' },
  {
    id: 'watch',
    label: 'Watch',
    description: 'Failures and backlog on the build',
  },
  {
    id: 'promote',
    label: 'Promote',
    description: 'Make it current. Not available here',
  },
  {
    id: 'drain',
    label: 'Drain',
    description: 'Wait for pinned runs on old builds',
  },
  { id: 'retire', label: 'Retire', description: 'Delete drained versions' },
];

/**
 * Where the rollout of one build has got to, from the status `deployment.describe-version` gives
 * it. A version that is registered but takes no runs (`inactive`, `created`) has done Create and
 * waits at Ramp; one that has no status the server names is placed there too, because nothing
 * claims it has progressed.
 */
const positions: Readonly<Record<string, number>> = {
  ramping: 2,
  current: 4,
  draining: 4,
  drained: 5,
};
export const stepPosition = (statusName: string): number =>
  positions[statusName] ?? 1;

const quoted = (value: string) =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The Visibility query for the runs pinned to one build, in one status. */
export const pinnedQuery = (
  deployment: string,
  build: string,
  status: 'Running' | 'Failed',
) =>
  `TemporalWorkerDeploymentVersion = ${quoted(`${deployment}:${build}`)} AND ExecutionStatus = '${status}'`;

/** A count from Visibility: read, failed, or still reading. A count that failed is not zero. */
export type Count =
  | { state: 'loading' }
  | { state: 'ready'; value: number }
  | { state: 'failed'; code: string };

/** The number a ready count holds, with thousands separated; `undefined` for one that is not known. */
export const countOf = (count: Count | undefined): string | undefined =>
  count?.state === 'ready' ? count.value.toLocaleString('en-US') : undefined;

/**
 * One count as a line says it: the number with its noun once it is read, otherwise the noun and a
 * note, `counting` while Visibility is asked and `not reported` when it could not be read.
 */
export function countLine(
  count: Count | undefined,
  noun: string,
): { label: string; note: string } {
  const number = countOf(count);
  if (number !== undefined) return { label: `${number} ${noun}`, note: '' };
  return {
    label: noun.charAt(0).toUpperCase() + noun.slice(1),
    note: count?.state === 'failed' ? ': not reported' : ': counting',
  };
}

/** What a draining build's badge says of the runs still pinned to it. */
export const pinnedLabel = (count: Count | undefined): string => {
  const number = countOf(count);
  if (number !== undefined) return `${number} runs still pinned`;
  return count?.state === 'failed'
    ? 'Pinned runs not reported'
    : 'Counting pinned runs';
};

/** `Nov 13`, or `Nov 13, 2025` when it is not this year. UTC, as the page's other times are. */
export function dayText(milliseconds: number, now: number): string {
  const sameYear =
    new Date(milliseconds).getUTCFullYear() === new Date(now).getUTCFullYear();
  return new Date(milliseconds).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

/** What a task type code means in a version's task queue list. */
export const taskTypeOf = (code: number): 'workflow' | 'activity' | 'nexus' =>
  code === 2 ? 'activity' : code === 3 ? 'nexus' : 'workflow';
export const taskTypeWord = {
  workflow: 'Workflow',
  activity: 'Activity',
  nexus: 'Nexus',
} as const;

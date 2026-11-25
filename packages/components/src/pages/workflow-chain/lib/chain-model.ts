// The chain as the page draws it, derived from what the gateway returned and nothing else: the
// runs `workflow.search` listed, the relations `workflow.trace` read, and each run's own
// `workflow.describe`. Nothing here is a literal build or a literal count.
import { approximateMilliseconds } from 'temporal-web';
import {
  buildKey,
  buildLabel,
  buildOfObservation,
  historyLengthOfObservation,
  type RunBuild,
} from './builds.js';
import type {
  TraceEdge,
  WorkflowDescription,
  WorkflowSummary,
  WorkflowTrace,
} from '../operations.js';

/** What reading one run's description came to. */
export type DescriptionResult =
  | { state: 'read'; description: WorkflowDescription }
  | { state: 'failed'; code: string; message: string };

export type BuildState =
  | { kind: 'known'; build: RunBuild; key: string; label: string }
  /** The run is open and no workflow task has completed, so the server reports no build yet. */
  | { kind: 'no-workflow-task' }
  /** The run's workers reported no build. */
  | { kind: 'unreported' }
  /** The run's History is gone, so its build and its end are not known. */
  | { kind: 'aged-out' }
  /** The trace stopped before this run, so its description was not read. */
  | { kind: 'not-inspected' }
  | { kind: 'unreadable'; code: string };

export type RunHistory =
  'complete' | 'partial' | 'unavailable' | 'not-inspected';

export type ChainRun = {
  runId: string;
  workflowId: string;
  namespace: string;
  /** `undefined` when neither Visibility nor the description knows it, as for an aged-out run. */
  status: WorkflowDescription['status'] | undefined;
  startedAt: number | undefined;
  history: RunHistory;
  inspectedEvents: number | undefined;
  /** How many events the run holds, from its description or from a trace that read it to its end. */
  events: number | undefined;
  build: BuildState;
  /** The successor edge that names the run after this one, when the trace read it. */
  next: TraceEdge | undefined;
};

export type ChainInput = {
  workflowId: string;
  namespace: string;
  /** The newest run, from `workflow.describe` on the workflow id. */
  newest: WorkflowDescription;
  listed: readonly WorkflowSummary[];
  trace: WorkflowTrace | undefined;
  descriptions: ReadonlyMap<string, DescriptionResult>;
};

const timeOf = (value: { seconds: string; nanos: number } | undefined) =>
  value === undefined ? undefined : approximateMilliseconds(value);

const sameChain = (
  execution: { workflowId: string; namespace: string },
  input: Pick<ChainInput, 'workflowId' | 'namespace'>,
) =>
  execution.workflowId === input.workflowId &&
  execution.namespace === input.namespace;

/** The runs of the chain, newest first, which is the order the page draws them. */
export function buildChain(input: ChainInput): ChainRun[] {
  const traceNodes = new Map(
    (input.trace?.nodes ?? [])
      .filter((node) => sameChain(node.execution, input))
      .map((node) => [node.execution.runId, node]),
  );
  const successors = (input.trace?.edges ?? []).filter(
    (edge) =>
      edge.relation === 'successor' &&
      sameChain(edge.from, input) &&
      sameChain(edge.to, input),
  );
  const nextOf = new Map(successors.map((edge) => [edge.from.runId, edge]));
  const previousOf = new Map(
    successors.map((edge) => [edge.to.runId, edge.from.runId]),
  );
  const listed = new Map(
    input.listed
      .filter((entry) => sameChain(entry.execution, input))
      .map((entry) => [entry.execution.runId, entry]),
  );

  // Newest first: walk back from the newest run along the trace's successor edges, then add the
  // listed runs the walk did not reach, newest start first.
  const order: string[] = [];
  const seen = new Set<string>();
  for (
    let runId: string | undefined = input.newest.execution.runId;
    runId !== undefined && !seen.has(runId);
    runId = previousOf.get(runId)
  ) {
    seen.add(runId);
    order.push(runId);
  }
  const rest = [...listed.values()]
    .filter((entry) => !seen.has(entry.execution.runId))
    .sort(
      (left, right) =>
        (timeOf(right.startTime) ?? 0) - (timeOf(left.startTime) ?? 0),
    );
  for (const entry of rest) order.push(entry.execution.runId);

  const known = new Map<string, DescriptionResult>(input.descriptions);
  known.set(input.newest.execution.runId, {
    state: 'read',
    description: input.newest,
  });

  const runs = order.map((runId): ChainRun => {
    const node = traceNodes.get(runId);
    const entry = listed.get(runId);
    const result = known.get(runId);
    const description =
      result?.state === 'read' ? result.description : undefined;
    const history: RunHistory = node?.history ?? 'not-inspected';
    const status = description?.status ?? entry?.status;
    const length = description
      ? historyLengthOfObservation(description.observation)
      : undefined;
    const events =
      length ?? (history === 'complete' ? node?.inspectedEvents : undefined);
    const build = buildStateOf({
      history,
      status,
      length,
      result,
      description,
    });
    return {
      runId,
      workflowId: input.workflowId,
      namespace: input.namespace,
      status,
      startedAt: timeOf(description?.startTime ?? entry?.startTime),
      history,
      inspectedEvents: node?.inspectedEvents,
      events,
      build,
      next: nextOf.get(runId),
    };
  });
  return withLabels(runs);
}

function buildStateOf({
  history,
  status,
  length,
  result,
  description,
}: {
  history: RunHistory;
  status: ChainRun['status'];
  length: number | undefined;
  result: DescriptionResult | undefined;
  description: WorkflowDescription | undefined;
}): BuildState {
  if (description !== undefined) {
    const build = buildOfObservation(description.observation);
    if (build !== undefined)
      return { kind: 'known', build, key: buildKey(build), label: '' };
    // An open run whose History holds fewer than four events has not completed a workflow task:
    // started, scheduled and started are the first three, and a completed task is the fourth.
    return status === 'running' && length !== undefined && length < 4
      ? { kind: 'no-workflow-task' }
      : { kind: 'unreported' };
  }
  if (result?.state === 'failed')
    return result.code === 'NOT_FOUND'
      ? { kind: 'aged-out' }
      : { kind: 'unreadable', code: result.code };
  return history === 'unavailable'
    ? { kind: 'aged-out' }
    : { kind: 'not-inspected' };
}

/** Labels need to know whether the chain used more than one deployment, so they come last. */
function withLabels(runs: ChainRun[]): ChainRun[] {
  const deployments = new Set(
    runs.flatMap((run) =>
      run.build.kind === 'known' ? [run.build.build.deployment] : [],
    ),
  );
  const includeDeployment = deployments.size > 1;
  return runs.map((run) =>
    run.build.kind === 'known'
      ? {
          ...run,
          build: {
            ...run.build,
            label: buildLabel(run.build.build, includeDeployment),
          },
        }
      : run,
  );
}

/** Whether any run of the chain reported a build at all. */
export const usesBuilds = (runs: readonly ChainRun[]) =>
  runs.some((run) => run.build.kind === 'known');

export type BuildChange = { from: string; to: string; newerRunId: string };

/** Where the build changed between two neighbouring runs whose builds are both known. */
export function buildChanges(
  runsNewestFirst: readonly ChainRun[],
): BuildChange[] {
  const changes: BuildChange[] = [];
  for (let index = 0; index < runsNewestFirst.length - 1; index++) {
    const newer = runsNewestFirst[index];
    const older = runsNewestFirst[index + 1];
    if (newer?.build.kind !== 'known' || older?.build.kind !== 'known')
      continue;
    if (newer.build.key !== older.build.key)
      changes.push({
        from: older.build.label,
        to: newer.build.label,
        newerRunId: newer.runId,
      });
  }
  return changes;
}

export type BuildSpan = { label: string; count: number };

/** Consecutive runs on one build, oldest first. A run with no known build is left out of a span. */
export function buildSpans(runsNewestFirst: readonly ChainRun[]): BuildSpan[] {
  const spans: (BuildSpan & { key: string })[] = [];
  for (const run of [...runsNewestFirst].reverse()) {
    if (run.build.kind !== 'known') continue;
    const last = spans.at(-1);
    if (last !== undefined && last.key === run.build.key) last.count += 1;
    else spans.push({ key: run.build.key, label: run.build.label, count: 1 });
  }
  return spans.map(({ label, count }) => ({ label, count }));
}

export type TraceFacts = {
  /** Runs of this chain whose History the trace read, and the runs the chain holds. */
  inspected: number;
  total: number;
  notReached: number;
  cutOff: number;
  unreadable: number;
  /** Whether the trace read as many runs as `maxRuns` allows. */
  atRunLimit: boolean;
  partial: boolean;
  limits: WorkflowTrace['limits'];
};

export function traceFacts(
  trace: WorkflowTrace,
  runs: readonly ChainRun[],
  input: Pick<ChainInput, 'workflowId' | 'namespace'>,
): TraceFacts {
  const nodes = trace.nodes.filter((node) => sameChain(node.execution, input));
  return {
    inspected: nodes.filter((node) => node.history !== 'unavailable').length,
    total: runs.length,
    notReached: runs.filter((run) => run.history === 'not-inspected').length,
    cutOff: nodes.filter((node) => node.history === 'partial').length,
    unreadable: nodes.filter((node) => node.history === 'unavailable').length,
    atRunLimit: trace.nodes.length >= trace.limits.maxRuns,
    partial: trace.partial,
    limits: trace.limits,
  };
}

/** Edges, with this chain's successor edges oldest first and any other relation after them. */
export function orderEdges(
  edges: readonly TraceEdge[],
  runsNewestFirst: readonly ChainRun[],
): TraceEdge[] {
  const position = new Map(
    [...runsNewestFirst].reverse().map((run, index) => [run.runId, index]),
  );
  const rank = (edge: TraceEdge) =>
    edge.relation === 'successor'
      ? (position.get(edge.from.runId) ?? Number.MAX_SAFE_INTEGER - 1)
      : Number.MAX_SAFE_INTEGER;
  return edges
    .map((edge, index) => ({ edge, index }))
    .sort((a, b) => rank(a.edge) - rank(b.edge) || a.index - b.index)
    .map(({ edge }) => edge);
}

export const shortRun = (runId: string) => `…${runId.slice(-6)}`;

/** A short run id inside a sentence: a word joiner keeps the ellipsis on the same line as the digits. */
export const shortRunInline = (runId: string) => `…\u2060${runId.slice(-6)}`;

const statusWords: Record<WorkflowDescription['status'], string> = {
  unspecified: 'Unknown',
  unknown: 'Unknown',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  canceled: 'Canceled',
  terminated: 'Terminated',
  'continued-as-new': 'Continued as new',
  'timed-out': 'Timed out',
  paused: 'Paused',
};
export const statusWord = (status: WorkflowDescription['status']) =>
  statusWords[status];

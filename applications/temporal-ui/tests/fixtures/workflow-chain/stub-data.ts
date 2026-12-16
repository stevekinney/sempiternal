// The gateway answers the workflow chain specs share: the runs of one workflow id, the trace that
// relates them, and each run's own description. A run says what it should look like and the
// answers are derived from that, so no spec states a build or a count the page did not read. Every
// shape is validated against the operation output schemas by the gateway stub.

import {
  namespaceListHandler,
  runArtifactsHandler,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

export const connectionId = 'local';
export const namespace = 'default';
export const workflowId = 'account-4f2a';
export const chainPath = `/connections/${connectionId}/namespaces/${namespace}/workflows/${workflowId}`;

/** A run id the page shortens to its last six characters, which are the run's number. */
export const runIdOf = (number: number) =>
  `c0ffee00-0000-4000-8000-c0ffee${String(number).padStart(6, '0')}`;
export const shortOf = (number: number) =>
  `…${String(number).padStart(6, '0')}`;
/** The same short id inside a sentence, where a word joiner holds the ellipsis to its digits. */
export const inlineShortOf = (number: number) =>
  `…\u2060${String(number).padStart(6, '0')}`;

export type StubRun = {
  number: number;
  status?:
    'running' | 'completed' | 'failed' | 'continued-as-new' | 'timed-out';
  /** Seconds after the first run's start. */
  startedAfter?: number;
  events?: number;
  /** The build the run's description reports, when worker versioning was on. */
  build?: { deployment: string; buildId: string };
  /** The run's History is gone: describing it answers NOT_FOUND. */
  agedOut?: boolean;
};

const statusCodes = {
  running: 1,
  completed: 2,
  failed: 3,
  'continued-as-new': 6,
  'timed-out': 5,
} as const;

const firstStart = Date.UTC(2026, 10, 6, 17, 0, 0) / 1000;
const time = (seconds: number) => ({ seconds: String(seconds), nanos: 0 });

const execution = (id: string, run: number) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace,
  workflowId: id,
  runId: runIdOf(run),
});

function infoOf(run: StubRun, id = workflowId) {
  const status = run.status ?? 'continued-as-new';
  const start = firstStart + (run.startedAfter ?? run.number * 60);
  return {
    execution: execution(id, run.number),
    status,
    statusCode: statusCodes[status],
    workflowType: 'account',
    startTime: time(start),
    ...(status === 'running' ? {} : { closeTime: time(start + 30) }),
  };
}

function descriptionOf(run: StubRun) {
  const info = infoOf(run);
  return {
    ...info,
    observation: {
      workflowExecutionInfo: {
        ...(run.events === undefined
          ? {}
          : { historyLength: String(run.events) }),
        ...(run.build === undefined
          ? {}
          : {
              versioningInfo: {
                deploymentVersion: {
                  deploymentName: run.build.deployment,
                  buildId: run.build.buildId,
                },
              },
            }),
      },
    },
    versioningOverride: { type: 'none' as const },
  };
}

export type ChainOptions = {
  /** Runs oldest first. The last one is the chain's newest run. */
  runs: StubRun[];
  /** When set, listing the runs fails with this code. */
  listingFails?: string;
  /** When set, `workflow.trace` fails with this code. */
  traceFails?: string;
};

const failure = (code: string, message: string): StubAnswer => ({
  error: {
    code: code as never,
    message,
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
});

/** What `workflow.trace` reads under the limits it was given: the newest runs, walked back. */
function traceOf(
  runs: StubRun[],
  input: { maxRuns: number; maxEventsPerRun: number },
) {
  const reached = runs.slice(-input.maxRuns);
  const nodes = reached.map((run) => {
    if (run.agedOut)
      return {
        execution: execution(workflowId, run.number),
        history: 'unavailable' as const,
        inspectedEvents: 0,
      };
    const events = run.events ?? 5;
    return {
      execution: execution(workflowId, run.number),
      history:
        events > input.maxEventsPerRun
          ? ('partial' as const)
          : ('complete' as const),
      inspectedEvents: Math.min(events, input.maxEventsPerRun),
    };
  });
  const edges = runs.flatMap((run, index) => {
    const previous = runs[index - 1];
    if (previous === undefined) return [];
    const previousNode = nodes.find(
      (node) => node.execution.runId === runIdOf(previous.number),
    );
    const closed = previousNode?.history === 'complete';
    if (!closed && !reached.includes(run)) return [];
    return [
      {
        relation: 'successor' as const,
        from: execution(workflowId, previous.number),
        to: execution(workflowId, run.number),
        observedIn: execution(
          workflowId,
          closed ? previous.number : run.number,
        ),
        eventId: String(closed ? (previous.events ?? 5) : 1),
      },
    ];
  });
  return {
    root: execution(workflowId, (runs.at(-1) as StubRun).number),
    nodes,
    edges,
    partial:
      reached.length < runs.length ||
      nodes.some((node) => node.history !== 'complete'),
    limits: {
      maxRuns: input.maxRuns,
      maxEventsPerRun: input.maxEventsPerRun,
    },
    observation: {},
  };
}

/** The reads of the chain page. The `requests` a spec asserts on are recorded by the gateway stub. */
export function chainHandlers(options: ChainOptions): StubHandlers {
  const { runs } = options;
  const newest = runs.at(-1) as StubRun;
  return {
    ...namespaceListHandler([namespace]),
    ...runArtifactsHandler(),
    'workflow.describe': (input) => {
      const { selector } = input as {
        selector: { kind: string; runId?: string };
      };
      if (selector.kind === 'workflow-chain')
        return { data: descriptionOf(newest) };
      const run = runs.find((item) => runIdOf(item.number) === selector.runId);
      if (run === undefined || run.agedOut)
        return failure('NOT_FOUND', 'Workflow execution not found.');
      return { data: descriptionOf(run) };
    },
    'workflow.search': () =>
      options.listingFails === undefined
        ? {
            data: {
              entries: [...runs]
                .reverse()
                .map((run) => ({ ...infoOf(run), observation: {} })),
            },
          }
        : failure(
            options.listingFails,
            'Visibility did not answer before the deadline.',
          ),
    'workflow.trace': (input) =>
      options.traceFails === undefined
        ? {
            data: traceOf(
              runs,
              input as { maxRuns: number; maxEventsPerRun: number },
            ),
          }
        : failure(
            options.traceFails,
            'The Temporal service did not answer before the deadline.',
          ),
  };
}

/** Nine runs that moved from one build to another twice, the chain the design draws. */
export const buildMoves: StubRun[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
  (number) => ({
    number,
    status:
      number === 9 ? ('completed' as const) : ('continued-as-new' as const),
    events: [17, 59, 5, 17, 11, 5, 11, 5, 11][number - 1] as number,
    build: {
      deployment: 'accounts',
      buildId:
        number <= 3 ? '2026.11.06' : number <= 7 ? '2026.11.13' : '2026.11.20',
    },
  }),
);

/** Three runs on one build, for the specs that need a short complete chain. */
export const shortChain: StubRun[] = [
  {
    number: 1,
    events: 11,
    build: { deployment: 'accounts', buildId: '2026.11.13' },
  },
  {
    number: 2,
    events: 11,
    build: { deployment: 'accounts', buildId: '2026.11.13' },
  },
  {
    number: 3,
    status: 'completed',
    events: 11,
    build: { deployment: 'accounts', buildId: '2026.11.13' },
  },
];

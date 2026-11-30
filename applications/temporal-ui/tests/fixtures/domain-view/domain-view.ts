// Stubbed workflow types with a registered contract, their runs, and the gateway handlers that
// serve them, validated against each operation's output schema by the stub. A type keeps its runs,
// so a decision sent through the stub moves a run from waiting to decided and the next read shows
// it. The stream is held until a spec releases a frame, as a long poll is.

import type { StubAnswer, StubHandlers } from '../../support/gateway-stub.ts';
import { accepted, capabilities, failure } from '../deployments/deployments.ts';

export { accepted, capabilities, failure };

export const connectionId = 'local';
export const namespaceName = 'default';
export const now = Date.parse('2026-11-20T21:45:00Z');

export type StubRun = {
  id: string;
  runId: string;
  /** What the contract's query answers with. */
  summary: string;
  reason?: string;
  facts?: { term: string; definition: string }[];
  /** Minutes before `now` that the run began to wait. */
  waitingMinutes?: number;
  /** Set once a decision was made, by the stub or before the page opened. */
  outcome?: 'Approved' | 'Rejected';
  decidedBy?: string;
  /** Minutes before `now` that the run closed; a run with one is closed. */
  closedMinutes?: number;
  /** The query of this run is refused. */
  queryFails?: boolean;
};
export type StubType = {
  name: string;
  /** Whether `application.describe` registers the contract for it. */
  declared: boolean;
  /** Whether the contract names the handlers a domain view needs. */
  complete?: boolean;
  /** The kind of the decision handlers. */
  kind?: 'signal' | 'update';
  runs: StubRun[];
};

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const approvals = (): StubType => ({
  name: 'approval',
  declared: true,
  kind: 'signal',
  runs: [
    {
      id: 'approval-061',
      runId: uuid(61),
      summary: '$456.00 from Dana Whitfield',
      reason: 'Total above the auto-approve limit',
      facts: [
        { term: 'Items', definition: '3 items' },
        { term: 'Ship to', definition: 'Portland, OR' },
      ],
      waitingMinutes: 42,
    },
    {
      id: 'approval-062',
      runId: uuid(62),
      summary: '$1,280.00 from Priya Nair',
      reason: 'New customer',
      waitingMinutes: 18,
    },
    {
      id: 'approval-063',
      runId: uuid(63),
      summary: '$412.50 from Sam Okafor',
      reason: 'Total above the auto-approve limit',
      waitingMinutes: 3,
    },
    {
      id: 'approval-058',
      runId: uuid(58),
      summary: '$512.00 from Lee Ng',
      outcome: 'Rejected',
      closedMinutes: 47,
    },
    {
      id: 'approval-057',
      runId: uuid(57),
      summary: '$433.10 from Ana Costa',
      outcome: 'Approved',
      closedMinutes: 74,
    },
  ],
});

/** A second type, to prove the page reads its type from its prop and never a fixed one. */
export const refunds = (): StubType => ({
  name: 'refund',
  declared: true,
  kind: 'update',
  runs: [
    {
      id: 'refund-9',
      runId: uuid(9),
      summary: '$20.00 back to Mina Park',
      reason: 'Item arrived damaged',
      waitingMinutes: 130,
    },
    {
      id: 'refund-7',
      runId: uuid(7),
      summary: '$75.00 back to Jo Ruiz',
      outcome: 'Approved',
      closedMinutes: 300,
    },
  ],
});

/** A type no manifest names. */
export const unregistered = (): StubType => ({
  name: 'shipment',
  declared: false,
  runs: [],
});

export const world = (): StubType[] => [approvals(), refunds(), unregistered()];

const payload = (value: unknown) => ({
  metadata: {
    encoding: Buffer.from('json/plain').toString('base64'),
  },
  data: Buffer.from(JSON.stringify(value)).toString('base64'),
});

const second = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

const minutesAgo = (minutes: number) => now - minutes * 60_000;

/** What the contract's query answers for one run. */
export const answerOf = (run: StubRun) => ({
  summary: run.summary,
  ...(run.reason === undefined ? {} : { reason: run.reason }),
  ...(run.facts === undefined ? {} : { facts: run.facts }),
  ...(run.waitingMinutes === undefined
    ? {}
    : { waitingSince: new Date(minutesAgo(run.waitingMinutes)).toISOString() }),
  ...(run.outcome === undefined ? {} : { outcome: run.outcome }),
  ...(run.decidedBy === undefined ? {} : { decidedBy: run.decidedBy }),
});

const executionOf = (run: StubRun) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace: namespaceName,
  workflowId: run.id,
  runId: run.runId,
});

const manifest = (types: StubType[]) => ({
  version: 1 as const,
  revision: 'r1',
  source: 'orders.manifest.ts',
  provenance: 'project-declared' as const,
  workflows: types
    .filter((type) => type.declared)
    .map((type) => ({
      namespace: namespaceName,
      taskQueues: ['orders'],
      workflowType: type.name,
      protocolVersion: '1',
      startSchema: { type: 'object' },
      messages: [
        {
          kind: 'query' as const,
          name: 'decision',
          inputSchema: { type: 'array' },
          outputSchema: { type: 'object' },
        },
        ...(type.complete === false
          ? []
          : [
              { name: 'approve', inputSchema: { type: 'array' } },
              { name: 'reject', inputSchema: { type: 'array' } },
            ].map((message) =>
              type.kind === 'update'
                ? {
                    kind: 'update' as const,
                    ...message,
                    outputSchema: { type: 'object' },
                  }
                : { kind: 'signal' as const, ...message },
            )),
      ],
    })),
});

const statusCodes = {
  running: 1,
  completed: 2,
} as const;

/** What a Visibility query for the type asks: its name and whether it wants the open or closed runs. */
export function parseQuery(query: string) {
  const match =
    /^WorkflowType = '([^']+)' AND ExecutionStatus (=|!=) 'Running'$/.exec(
      query,
    );
  return match === null
    ? undefined
    : { type: match[1]!, open: match[2] === '=' };
}

export type Control = {
  /** Answers the oldest held poll with this frame. */
  send(frame: object): void;
  /** How many polls the page has made and not had answered. */
  pending(): number;
};

/**
 * The handlers a domain view needs on a host that allows direct commands. A decision changes the
 * run it names, and a spec lets the stream speak through the returned control.
 */
export function domainHandlers(types: StubType[] = world()) {
  const waiters: ((frame: object) => void)[] = [];
  const control: Control = {
    send: (frame) => waiters.shift()?.(frame),
    pending: () => waiters.length,
  };
  const find = (workflowId: string) =>
    types.flatMap((type) => type.runs).find((run) => run.id === workflowId);
  const decide = (input: unknown, outcome: 'Approved' | 'Rejected') => {
    const { execution } = input as { execution: { workflowId: string } };
    const run = find(execution.workflowId);
    if (run !== undefined) {
      run.outcome = outcome;
      run.closedMinutes = 0;
    }
  };
  const nameOf = (input: unknown) =>
    (input as { name: string }).name === 'approve' ? 'Approved' : 'Rejected';
  const handlers: StubHandlers = {
    'connection.capabilities': capabilities(),
    'application.describe': () => ({ data: manifest(types) }),
    'workflow.search': (input) => {
      const { criteria } = input as { criteria: { query: string } };
      const parsed = parseQuery(criteria.query);
      const type = types.find((candidate) => candidate.name === parsed?.type);
      const runs = (type?.runs ?? []).filter(
        (run) => (run.closedMinutes === undefined) === parsed?.open,
      );
      return {
        data: {
          entries: runs.map((run) => ({
            execution: executionOf(run),
            status: run.closedMinutes === undefined ? 'running' : 'completed',
            statusCode:
              statusCodes[
                run.closedMinutes === undefined ? 'running' : 'completed'
              ],
            workflowType: type?.name,
            startTime: second(minutesAgo(600)),
            ...(run.closedMinutes === undefined
              ? {}
              : { closeTime: second(minutesAgo(run.closedMinutes)) }),
            observation: {},
          })),
          observation: {},
        },
      };
    },
    'workflow.query': (input) => {
      const { execution } = input as { execution: { workflowId: string } };
      const run = find(execution.workflowId);
      if (run === undefined)
        return failure('UNAVAILABLE', 'No such run.') as StubAnswer;
      if (run.queryFails === true)
        return failure('UNAVAILABLE', 'The worker did not answer.');
      return { data: { result: [payload(answerOf(run))], observation: {} } };
    },
    'workflow.signal': (input) => {
      decide(input, nameOf(input));
      return accepted();
    },
    'workflow.update': (input) => {
      decide(input, nameOf(input));
      const { execution, updateId } = input as {
        execution: object;
        updateId: string;
      };
      return {
        data: {
          stage: 'accepted' as const,
          execution,
          updateId,
          observation: {},
        },
      };
    },
    'workflow-stream.poll': () =>
      new Promise<StubAnswer>((resolve) =>
        waiters.push((frame) => resolve({ data: frame })),
      ),
  };
  return { handlers, control };
}

export const itemsFrame = (offset: number) => ({
  state: 'items' as const,
  items: [{ topic: 'decisions', offset, payload: payload({ changed: true }) }],
  nextOffset: offset + 1,
  moreReady: false,
});

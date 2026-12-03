// Stubbed workflow types with a registered contract, their runs, and the gateway handlers that
// serve them, validated against each operation's output schema by the stub. The contract is the
// repository's own: `approvalContract` (`fixtures/temporal/approval-contract.ts`) names the
// `decision` query, the versioned `decide` update and their schemas, and the stub answers them as
// `approvalWorkflow` does. A decision reserves a run until the application releases it, so a
// decision sent through the stub marks the run pending; a spec releases it by deciding the run, as
// the application does. The stream is held until a spec releases a frame, as a long poll is.

import { z } from 'zod';
import { approvalContract } from '../../../../../fixtures/temporal/approval-contract.ts';
import type { StubAnswer, StubHandlers } from '../../support/gateway-stub.ts';
import { accepted, capabilities, failure } from '../deployments/deployments.ts';

export { accepted, capabilities, failure };

export const connectionId = 'local';
export const namespaceName = 'default';
export const now = Date.parse('2026-11-20T21:45:00Z');

const { messages } = approvalContract;
export const contractNames = {
  query: messages.status.name,
  decide: messages.decide.name,
};
const jsonSchema = (schema: z.ZodType, io: 'input' | 'output') =>
  z.toJSONSchema(schema, { io, target: 'draft-07' }) as Record<string, unknown>;

/** The messages `application.describe` lists for a workflow type that registers the decision contract. */
export const decisionMessages = [
  {
    kind: 'query' as const,
    name: messages.status.name,
    description: messages.status.description,
    inputSchema: jsonSchema(messages.status.input, 'input'),
    outputSchema: jsonSchema(messages.status.output, 'output'),
  },
  {
    kind: 'update' as const,
    name: messages.decide.name,
    description: messages.decide.description,
    inputSchema: jsonSchema(messages.decide.input, 'input'),
    outputSchema: jsonSchema(messages.decide.output, 'output'),
  },
];

export type Decision = z.output<typeof messages.decide.output>;

export type StubRun = {
  id: string;
  runId: string;
  /** The version the `decision` query reports, and a decision must carry. */
  version?: number;
  /** Minutes before `now` that the run began, which is when it began to wait. */
  waitingMinutes?: number;
  /** A decision is reserved and waits to be applied. */
  pending?: boolean;
  /** Set once a decision was applied, by the stub or before the page opened. */
  decision?: Decision;
  /** Minutes before `now` that the run closed; a run with one is closed. */
  closedMinutes?: number;
  /** The query of this run is refused. */
  queryFails?: boolean;
};
export type StubType = {
  name: string;
  /** Whether `application.describe` registers the contract for it. */
  declared: boolean;
  /** Whether the contract names the update a domain view needs. */
  complete?: boolean;
  runs: StubRun[];
};

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const approvals = (): StubType => ({
  name: approvalContract.workflowType,
  declared: true,
  runs: [
    { id: 'approval-061', runId: uuid(61), waitingMinutes: 42 },
    { id: 'approval-062', runId: uuid(62), waitingMinutes: 18 },
    { id: 'approval-063', runId: uuid(63), waitingMinutes: 3 },
    {
      id: 'approval-058',
      runId: uuid(58),
      version: 2,
      waitingMinutes: 120,
      decision: 'rejected',
      closedMinutes: 47,
    },
    {
      id: 'approval-057',
      runId: uuid(57),
      version: 2,
      waitingMinutes: 200,
      decision: 'approved',
      closedMinutes: 74,
    },
  ],
});

/** A second type with the same contract, to prove the page reads its type from its prop and never a fixed one. */
export const refunds = (): StubType => ({
  name: 'refundWorkflow',
  declared: true,
  runs: [
    { id: 'refund-9', runId: uuid(9), waitingMinutes: 130 },
    {
      id: 'refund-7',
      runId: uuid(7),
      version: 2,
      waitingMinutes: 400,
      decision: 'approved',
      closedMinutes: 300,
    },
  ],
});

/** A type no manifest names. */
export const unregistered = (): StubType => ({
  name: 'shipmentWorkflow',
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
  version: run.version ?? 1,
  pending: run.pending === true,
  ...(run.decision === undefined ? {} : { decision: run.decision }),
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
      messages:
        type.complete === false ? [decisionMessages[0]!] : decisionMessages,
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
  const identity = (execution: object, updateId: string) => ({
    execution,
    updateId,
    observation: {},
  });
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
            startTime: second(minutesAgo(run.waitingMinutes ?? 600)),
            ...(run.closedMinutes === undefined
              ? {}
              : { closeTime: second(minutesAgo(run.closedMinutes)) }),
            observation: {},
          })),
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
    'workflow.update': (input) => {
      const {
        execution,
        updateId,
        name,
        arguments: sent,
      } = input as {
        execution: { workflowId: string };
        updateId: string;
        name: string;
        arguments: { values: [{ version: number; decision: Decision }] };
      };
      const run = find(execution.workflowId);
      const [request] = sent.values;
      if (
        name !== contractNames.decide ||
        run === undefined ||
        request === undefined
      )
        return failure('UNAVAILABLE', 'No such run.');
      // The workflow's validator refuses a decision against a stale version, while another is
      // reserved and once one is applied: the update completes with the workflow's failure.
      if (
        request.version !== (run.version ?? 1) ||
        run.pending === true ||
        run.decision !== undefined
      )
        return {
          data: {
            stage: 'completed' as const,
            ...identity(execution, updateId),
            outcome: {
              type: 'failure' as const,
              failure: {
                message: 'Decision conflicts with current application state',
                info: {
                  type: 'application' as const,
                  attributes: { type: 'DecisionConflict', nonRetryable: true },
                },
              },
            },
          },
        };
      run.pending = true;
      return {
        data: { stage: 'accepted' as const, ...identity(execution, updateId) },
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

/** The application releases a reserved decision: the run applies it and closes. */
export function release(run: StubRun, decision: Decision) {
  run.pending = false;
  run.decision = decision;
  run.version = (run.version ?? 1) + 1;
  run.closedMinutes = 0;
}

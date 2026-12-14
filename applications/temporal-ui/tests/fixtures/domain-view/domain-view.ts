// Stubbed workflow types with a registered approval contract, their runs, and the gateway handlers
// that serve them, validated against each operation's output schema by the stub. The contract is
// the durable approval protocol from `sempiternal-web`: a type registers the
// `sempiternal.approval.state` Query and the `sempiternal.approval.decide` Update, and the page
// reads and decides through `approval.inspect` and `approval.decide`. The stub's `approval.decide`
// behaves as the host and the Workflow helper do together: it records the host's principal as the
// reviewer, returns the original receipt for the same command, and refuses with the protocol's
// failure types. The stream is held until a spec releases a frame, as a long poll is.

import { z } from 'zod';
import {
  approvalFailureTypes,
  approvalMessageNames,
  approvalMessages,
  approvalOperations,
} from 'sempiternal-web';
import type {
  ApprovalAuditEntry,
  ApprovalReceipt,
  ApprovalState,
} from 'sempiternal-web';
import type { StubAnswer, StubHandlers } from '../../support/gateway-stub.ts';
import { accepted, capabilities, failure } from '../deployments/deployments.ts';

export { accepted, capabilities, failure };

export const contractNames = approvalMessageNames;
export const connectionId = 'local';
export const namespaceName = 'default';
export const now = Date.parse('2026-11-20T21:45:00Z');
/** The principal the local host authenticates, which `approval.decide` records as the reviewer. */
export const reviewer = 'local';

const jsonSchema = (schema: z.ZodType, io: 'input' | 'output') =>
  z.toJSONSchema(schema, { io, target: 'draft-07' }) as Record<string, unknown>;

/** The messages `application.describe` lists for a workflow type that registers the approval protocol. */
export const decisionMessages = [
  {
    kind: 'query' as const,
    name: approvalMessages.state.name,
    description: approvalMessages.state.description,
    inputSchema: jsonSchema(approvalMessages.state.input, 'input'),
    outputSchema: jsonSchema(approvalMessages.state.output, 'output'),
  },
  {
    kind: 'update' as const,
    name: approvalMessages.decide.name,
    description: approvalMessages.decide.description,
    inputSchema: jsonSchema(approvalMessages.decide.input, 'input'),
    outputSchema: jsonSchema(approvalMessages.decide.output, 'output'),
  },
];

export type Outcome = ApprovalReceipt['outcome'];

export type StubRun = {
  id: string;
  runId: string;
  /** What the request asks: an action summary, its operation and target. */
  summary?: string;
  operation?: string;
  target?: string;
  /** The revision a decision must carry. */
  revision?: number;
  /** Minutes before `now` that the run began, which is when the request was made. */
  waitingMinutes?: number;
  /** Minutes after `now` that the Workflow expires the request. */
  expiresInMinutes?: number;
  /** How the request stands. A run with a decision is decided. */
  status?: ApprovalState['status'];
  decision?: ApprovalReceipt;
  cancellationReason?: string;
  /** Minutes before `now` that the run closed; a run with one is closed. */
  closedMinutes?: number;
  /** `approval.inspect` of this run is refused. */
  inspectFails?: boolean;
  /** The state Query cannot be answered, so only History speaks for the run. */
  stateUnavailable?: boolean;
};
export type StubType = {
  name: string;
  /** Whether `application.describe` registers the contract for it. */
  declared: boolean;
  /** Whether the contract names the Update a domain view needs. */
  complete?: boolean;
  runs: StubRun[];
};

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const minutesAgo = (minutes: number) => now - minutes * 60_000;

/** The receipt of a decision someone made before the page opened. */
export const receiptOf = (
  run: StubRun,
  outcome: Outcome,
  by: string,
  decidedMinutesAgo: number,
  reason?: string,
): ApprovalReceipt => ({
  approvalId: run.id,
  revision: run.revision ?? 1,
  actionDigest: digestOf(run),
  outcome,
  commandId: `${run.id}-command`,
  commandDigest: 'e'.repeat(64),
  reviewer: by,
  ...(reason === undefined ? {} : { reason }),
  decidedAt: minutesAgo(decidedMinutesAgo),
});

const decidedRun = (
  run: StubRun,
  outcome: Outcome,
  by: string,
  closedMinutes: number,
  reason?: string,
): StubRun => ({
  ...run,
  status: 'decided',
  closedMinutes,
  decision: receiptOf(run, outcome, by, closedMinutes, reason),
});

export const approvals = (): StubType => ({
  name: 'approvalRequestWorkflow',
  declared: true,
  runs: [
    {
      id: 'approval-061',
      runId: uuid(61),
      summary: 'Deploy api:42 to production',
      operation: 'deployment.apply',
      target: 'service/api',
      waitingMinutes: 42,
      expiresInMinutes: 135,
    },
    {
      id: 'approval-062',
      runId: uuid(62),
      summary: 'Scale workers to 12',
      operation: 'worker-fleet.scale',
      target: 'queue/orders',
      waitingMinutes: 18,
    },
    {
      id: 'approval-063',
      runId: uuid(63),
      operation: 'namespace.update',
      target: 'namespace/payments',
      waitingMinutes: 3,
    },
    decidedRun(
      {
        id: 'approval-058',
        runId: uuid(58),
        summary: 'Deploy api:41 to production',
        waitingMinutes: 120,
      },
      'rejected',
      'dana',
      47,
      'The image failed its scan',
    ),
    decidedRun(
      {
        id: 'approval-057',
        runId: uuid(57),
        summary: 'Rotate the signing key',
        waitingMinutes: 200,
      },
      'approved',
      'sam',
      74,
    ),
  ],
});

/** A second type with the same contract, to prove the page reads its type from its prop and never a fixed one. */
export const refunds = (): StubType => ({
  name: 'refundApproval',
  declared: true,
  runs: [
    {
      id: 'refund-9',
      runId: uuid(9),
      summary: 'Refund order 9',
      waitingMinutes: 130,
    },
    decidedRun(
      { id: 'refund-7', runId: uuid(7), waitingMinutes: 400 },
      'approved',
      'sam',
      300,
    ),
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

/** Each run's action digest: 64 lowercase hex characters, distinct per run. */
export const digestOf = (run: StubRun) =>
  Number.parseInt(run.runId.slice(-12), 10).toString(16).padStart(64, 'a');

/** The state the approval Query answers for one run. */
export const stateOf = (run: StubRun): ApprovalState => ({
  protocolVersion: '1',
  approvalId: run.id,
  revision: run.revision ?? 1,
  actionDigest: digestOf(run),
  action: {
    operation: run.operation ?? 'deployment.apply',
    target: run.target ?? 'service/api',
    version: '1',
    ...(run.summary === undefined ? {} : { summary: run.summary }),
  },
  requestedBy: 'requester',
  expiresAt: now + (run.expiresInMinutes ?? 240) * 60_000,
  status: run.decision === undefined ? (run.status ?? 'open') : 'decided',
  ...(run.decision === undefined ? {} : { decision: run.decision }),
  ...(run.closedMinutes === undefined
    ? {}
    : { closedAt: minutesAgo(run.closedMinutes) }),
  ...(run.cancellationReason === undefined
    ? {}
    : { cancellationReason: run.cancellationReason }),
});

const executionOf = (run: StubRun) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace: namespaceName,
  workflowId: run.id,
  runId: run.runId,
});

/** What History records for one run, as `approval.inspect` projects it. */
const auditOf = (run: StubRun): ApprovalAuditEntry[] => {
  const entries: ApprovalAuditEntry[] = [
    {
      kind: 'requested',
      eventId: '1',
      at: minutesAgo(run.waitingMinutes ?? 600),
      principal: { type: 'user', name: 'requester' },
    },
  ];
  if (run.decision !== undefined) {
    const updateId = `${run.decision.commandId}.${run.decision.commandDigest}`;
    const { decidedAt: _decidedAt, ...decision } = run.decision;
    entries.push(
      {
        kind: 'decision-accepted',
        eventId: '9',
        at: run.decision.decidedAt,
        updateId,
        decision,
      },
      {
        kind: 'decision-completed',
        eventId: '10',
        at: run.decision.decidedAt,
        updateId,
        receipt: run.decision,
      },
    );
  }
  if (run.closedMinutes !== undefined)
    entries.push({
      kind: 'closed',
      eventId: '12',
      at: minutesAgo(run.closedMinutes),
      eventType: 'workflow-execution-completed',
    });
  return entries;
};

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

/** A refusal as `approval.decide` reports it: the protocol's failure type in `details`. */
export const refusal = (
  failureType: string,
  message = 'The approval refused the decision.',
): StubAnswer => ({
  error: {
    code:
      failureType === approvalFailureTypes.invalid ||
      failureType === approvalFailureTypes.unbound
        ? 'INVALID_INPUT'
        : 'CONFLICT',
    message,
    retry: 'do-not-retry',
    outcome: 'rejected',
    details: { failureType },
  },
});

export type Control = {
  /** Answers the oldest held poll with this frame. */
  send(frame: object): void;
  /** How many polls the page has made and not had answered. */
  pending(): number;
};

type DecideInput = {
  execution: { workflowId: string };
  approvalId: string;
  revision: number;
  actionDigest: string;
  outcome: Outcome;
  commandId: string;
  reason?: string;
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
  /** Every command `approval.decide` recorded, by command ID, with the content it carried. */
  const commands = new Map<
    string,
    { content: string; receipt: ApprovalReceipt }
  >();
  const find = (workflowId: string) =>
    types.flatMap((type) => type.runs).find((run) => run.id === workflowId);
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
    'approval.inspect': (input) => {
      const { execution } = input as { execution: { workflowId: string } };
      const run = find(execution.workflowId);
      if (run === undefined)
        return failure('UNAVAILABLE', 'No such run.') as StubAnswer;
      if (run.inspectFails === true)
        return failure('UNAVAILABLE', 'The worker did not answer.');
      return {
        data: approvalOperations.inspect.output.parse({
          execution: executionOf(run),
          state:
            run.stateUnavailable === true
              ? { state: 'unavailable', code: 'UNAVAILABLE' }
              : { state: 'available', value: stateOf(run) },
          audit: auditOf(run),
          historyComplete: true,
        }),
      };
    },
    'approval.decide': (input) => {
      const sent = input as DecideInput;
      const run = find(sent.execution.workflowId);
      if (run === undefined) return failure('UNAVAILABLE', 'No such run.');
      const content = JSON.stringify([
        sent.approvalId,
        sent.revision,
        sent.actionDigest,
        sent.outcome,
        sent.reason,
      ]);
      // The same command returns its original receipt; changed content under it is a conflict.
      const earlier = commands.get(sent.commandId);
      if (earlier !== undefined)
        return earlier.content === content
          ? {
              data: {
                updateId: `${sent.commandId}.${earlier.receipt.commandDigest}`,
                receipt: earlier.receipt,
              },
            }
          : refusal(approvalFailureTypes.commandConflict);
      const state = stateOf(run);
      if (state.status === 'decided')
        return refusal(approvalFailureTypes.decisionConflict);
      if (state.status === 'expired')
        return refusal(approvalFailureTypes.expired);
      if (state.status === 'canceled')
        return refusal(approvalFailureTypes.canceled);
      if (run.closedMinutes !== undefined)
        return refusal(approvalFailureTypes.closed);
      if (sent.approvalId !== state.approvalId)
        return refusal(approvalFailureTypes.actionMismatch);
      if (sent.revision !== state.revision)
        return refusal(approvalFailureTypes.staleRevision);
      if (sent.actionDigest !== state.actionDigest)
        return refusal(approvalFailureTypes.actionMismatch);
      const receipt: ApprovalReceipt = {
        approvalId: sent.approvalId,
        revision: sent.revision,
        actionDigest: sent.actionDigest,
        outcome: sent.outcome,
        commandId: sent.commandId,
        commandDigest: 'f'.repeat(64),
        reviewer,
        ...(sent.reason === undefined ? {} : { reason: sent.reason }),
        decidedAt: now,
      };
      commands.set(sent.commandId, { content, receipt });
      run.decision = receipt;
      run.status = 'decided';
      return {
        data: approvalOperations.decide.output.parse({
          updateId: `${sent.commandId}.${receipt.commandDigest}`,
          receipt,
        }),
      };
    },
    'workflow-stream.poll': () =>
      new Promise<StubAnswer>((resolve) =>
        waiters.push((frame) => resolve({ data: frame })),
      ),
  };
  return { handlers, control, commands };
}

export const itemsFrame = (offset: number) => ({
  state: 'items' as const,
  items: [{ topic: 'decisions', offset, payload: payload({ changed: true }) }],
  nextOffset: offset + 1,
  moreReady: false,
});

/** Someone else decides a run while the page is open; the Workflow then closes it. */
export function decideElsewhere(
  run: StubRun,
  outcome: Outcome,
  by = 'dana',
  close = true,
) {
  run.decision = receiptOf(run, outcome, by, 0);
  run.status = 'decided';
  if (close) run.closedMinutes = 0;
}

/** The requester revises a run's request, so a decision bound to the earlier revision is stale. */
export function revise(run: StubRun) {
  run.revision = (run.revision ?? 1) + 1;
}

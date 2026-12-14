// What the domain view says about the runs of one workflow type. Each run holds one durable
// approval request, which `approval.inspect` reads: the request's state from its Query, and an
// audit trail from History. The state names the action (its operation, target, version and an
// optional summary), the revision and action digest a decision is bound to, when the request
// expires, and how it settled: decided, with the reviewer and reason the receipt records, expired
// or canceled. A closed Run that no Worker answers for still has its receipt in History, so the
// audit's receipt stands in for the state. The view never guesses at anything else about the run.
import type {
  ApprovalAuditEntry,
  ApprovalInspection,
  ApprovalReceipt,
  ApprovalState,
  WorkflowExecution,
} from 'sempiternal-web';
import type { Outcome } from './contract.js';

export type ItemFact = { term: string; definition: string };

/** What a decision is sent against: the request as the run last reported it. */
export type DecisionBinding = {
  approvalId: string;
  revision: number;
  actionDigest: string;
};

export type DomainItem = {
  /** The run's own identity: the workflow id, which is exact and unique among open runs. */
  id: string;
  runId: string;
  /** The run, exactly as Visibility named it, which every call about it carries. */
  execution: WorkflowExecution;
  /** False when neither the run's state nor a recorded receipt could be read. */
  readable: boolean;
  /** What the item is called: the action's summary, else its operation and target, else the run. */
  summary: string;
  /** How the request stands, when it could be read. */
  status: ApprovalState['status'] | undefined;
  /** The request a decision is bound to, while it is open. */
  binding: DecisionBinding | undefined;
  facts: ItemFact[];
  /** When the request was made: the run's start. */
  waitingSince: number | undefined;
  /** When the Workflow expires the request. */
  expiresAt: number | undefined;
  /** The outcome as the page says it, or the word for how the run ended when it reports none. */
  outcome: string | undefined;
  /** Who decided, as the receipt records the authenticated reviewer. */
  reviewer: string | undefined;
  reason: string | undefined;
  /** The command a recorded decision carried, so this visit can recognise its own. */
  commandId: string | undefined;
  decidedAt: number | undefined;
  closed: boolean;
  audit: readonly ApprovalAuditEntry[];
  /** False when History could not be read to its end, so the audit may be missing entries. */
  historyComplete: boolean;
};

const quoted = (value: string) =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The Visibility query for every run of a type. */
export const typeQuery = (workflowType: string) =>
  `WorkflowType = ${quoted(workflowType)}`;

/** The Visibility query for the runs of a type that are still open. */
export const waitingQuery = (workflowType: string) =>
  `${typeQuery(workflowType)} AND ExecutionStatus = 'Running'`;

/** The Visibility query for the runs of a type that have closed. */
export const decidedQuery = (workflowType: string) =>
  `${typeQuery(workflowType)} AND ExecutionStatus != 'Running'`;

/** The word a decision takes on the wire. */
export const wireOutcome = (outcome: Outcome) =>
  outcome === 'Approved' ? ('approved' as const) : ('rejected' as const);

/** `approved` as the page says it: `Approved`. */
const outcomeOf = (outcome: ApprovalReceipt['outcome']): Outcome =>
  outcome === 'approved' ? 'Approved' : 'Rejected';

/** How a request that settled without a decision is said. */
const settledWord = {
  expired: 'Expired',
  canceled: 'Canceled',
} as const;

/** The receipt History recorded, when the state could not be read. */
const recordedReceipt = (audit: readonly ApprovalAuditEntry[]) => {
  // A Workflow may open one request after another, so the latest receipt is the current one.
  for (const entry of [...audit].reverse())
    if (entry.kind === 'decision-completed' && entry.receipt)
      return entry.receipt;
  return undefined;
};

/** `Nov 20, 21:44`, in UTC, as the page says it. */
export function stampText(milliseconds: number): string {
  return new Date(milliseconds).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  });
}

/**
 * One run as an item, from what `approval.inspect` answered for it. A run whose inspection failed,
 * or whose state could not be read and whose History holds no receipt, is unreadable.
 */
export function itemOf(
  run: WorkflowExecution,
  inspection: ApprovalInspection | undefined,
  closed: {
    closed: boolean;
    status: string;
    closeTime: number | undefined;
    startTime?: number | undefined;
  },
): DomainItem {
  const audit = inspection?.audit ?? [];
  const base = {
    id: run.workflowId,
    runId: run.runId,
    execution: run,
    closed: closed.closed,
    waitingSince: closed.startTime,
    audit,
    historyComplete: inspection?.historyComplete ?? true,
  };
  const state =
    inspection?.state.state === 'available'
      ? inspection.state.value
      : undefined;
  // An available state speaks for the current request alone: a receipt in History may belong to an
  // earlier request the same Run settled. Only a Run whose state cannot be read falls back to History.
  const receipt = state === undefined ? recordedReceipt(audit) : state.decision;
  const decided = receipt
    ? {
        outcome: outcomeOf(receipt.outcome),
        reviewer: receipt.reviewer,
        reason: receipt.reason,
        commandId: receipt.commandId,
        decidedAt: receipt.decidedAt,
      }
    : {
        outcome: undefined,
        reviewer: undefined,
        reason: undefined,
        commandId: undefined,
        decidedAt: undefined,
      };
  if (state === undefined) {
    return {
      ...base,
      ...decided,
      readable: receipt !== undefined,
      summary: run.workflowId,
      status: receipt === undefined ? undefined : 'decided',
      binding: undefined,
      facts:
        receipt === undefined
          ? []
          : [{ term: 'Revision', definition: String(receipt.revision) }],
      expiresAt: undefined,
      outcome: decided.outcome ?? (closed.closed ? closed.status : undefined),
      decidedAt: decided.decidedAt ?? closed.closeTime,
    };
  }
  const { action } = state;
  const facts: ItemFact[] = [
    { term: 'Operation', definition: action.operation },
    { term: 'Target', definition: action.target },
    { term: 'Revision', definition: String(state.revision) },
    ...(state.requestedBy === undefined
      ? []
      : [{ term: 'Requested by', definition: state.requestedBy }]),
    ...(state.status === 'open'
      ? [{ term: 'Expires', definition: `${stampText(state.expiresAt)} UTC` }]
      : []),
  ];
  const settled =
    state.status === 'expired' || state.status === 'canceled'
      ? settledWord[state.status]
      : undefined;
  return {
    ...base,
    ...decided,
    readable: true,
    summary: action.summary ?? `${action.operation} on ${action.target}`,
    status: state.status,
    binding:
      state.status === 'open'
        ? {
            approvalId: state.approvalId,
            revision: state.revision,
            actionDigest: state.actionDigest,
          }
        : undefined,
    facts,
    expiresAt: state.expiresAt,
    outcome:
      decided.outcome ?? settled ?? (closed.closed ? closed.status : undefined),
    decidedAt:
      decided.decidedAt ??
      (state.closedAt === undefined ? closed.closeTime : state.closedAt),
    ...(state.status === 'canceled' && state.cancellationReason !== undefined
      ? { reason: state.cancellationReason }
      : {}),
  };
}

/**
 * Whether the run still waits on a decision. An open request waits; so does an open run whose
 * state could not be read, which the list marks unreadable rather than hide. A request that
 * settled, whether its run is still open or not, has left the queue.
 */
export const isWaiting = (item: DomainItem) =>
  !item.closed && (item.status === 'open' || item.status === undefined);

/** Oldest first, so the head of the queue is the run that has waited longest. */
export function byAge(left: DomainItem, right: DomainItem): number {
  if (left.waitingSince === undefined && right.waitingSince === undefined)
    return 0;
  if (left.waitingSince === undefined) return 1;
  if (right.waitingSince === undefined) return -1;
  return left.waitingSince - right.waitingSince;
}

/** `42 min`, `2 hr 5 min`, or `under a minute`: how long an item has waited. */
export function ageText(since: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

/** `timed-out` as the page says it: `Timed out`. */
export const statusWord = (status: string) => {
  const spaced = status.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** The verb a decision's outcome takes: `Approved` is `approve`. */
export const outcomeWord = (outcome: Outcome) =>
  outcome === 'Approved' ? 'approve' : 'reject';

/** One audit entry and when it happened: `Requested by alice, Nov 20, 21:03 UTC`. */
export const auditLine = (entry: ApprovalAuditEntry) =>
  entry.at === undefined
    ? auditText(entry)
    : `${auditText(entry)}, ${stampText(entry.at)} UTC`;

/** `Run completed`: how a closing History event is said. */
const closedWord = (eventType: string) =>
  `Run ${eventType.replace(/^workflow-execution-/, '').replace(/-/g, ' ')}`;

/**
 * One audit entry as a line of the request's history: what happened, and who did it when History
 * records it. A decision the Workflow refused says the protocol's failure type.
 */
export function auditText(entry: ApprovalAuditEntry): string {
  switch (entry.kind) {
    case 'requested':
      return entry.principal === undefined
        ? 'Requested'
        : `Requested by ${entry.principal.name}`;
    case 'decision-accepted':
      return entry.decision === undefined
        ? 'Decision accepted'
        : `${outcomeOf(entry.decision.outcome)} by ${entry.decision.reviewer}, accepted`;
    case 'decision-completed':
      if (entry.receipt !== undefined)
        return `${outcomeOf(entry.receipt.outcome)} by ${entry.receipt.reviewer}, recorded`;
      return entry.failureType === undefined
        ? 'Decision completed'
        : `Decision refused: ${entry.failureType}`;
    case 'cancellation-requested':
      return entry.principal === undefined
        ? 'Cancellation requested'
        : `Cancellation requested by ${entry.principal.name}`;
    case 'closed':
      return closedWord(entry.eventType);
  }
}

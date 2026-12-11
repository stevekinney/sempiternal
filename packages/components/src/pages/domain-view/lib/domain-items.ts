// What the domain view says about the runs of one workflow type. Each run answers the contract's
// query with `{ version, pending, decision? }`: the version a decision must be made against,
// whether a decision is reserved and waiting to be applied, and the decision once one is applied.
// The view reads that answer and nothing else about the run, and never guesses at a payload it
// cannot read. The contract carries no summary, reason or author, so an item is named by its
// workflow id and waits from the moment its run started.
import type { WirePayload, WorkflowExecution } from 'sempiternal-web';
import { answerOf } from '../../run-messages/lib/answer.js';
import type { Outcome } from './contract.js';

export type ItemFact = { term: string; definition: string };

export type DomainItem = {
  /** The run's own identity: the workflow id, which is exact and unique among open runs. */
  id: string;
  runId: string;
  /** The run, exactly as Visibility named it, which every call about it carries. */
  execution: WorkflowExecution;
  /** False when the run's query could not be read or did not answer in the shape the contract names. */
  readable: boolean;
  /** What the item is called: the run's workflow id, since the contract names nothing else. */
  summary: string;
  /** The version a decision on this run is made against, as the query last reported it. */
  version: number | undefined;
  /** Whether a decision is reserved on the run and waits to be applied. */
  pending: boolean;
  facts: ItemFact[];
  /** When the run began, which is when it began to wait for a decision. */
  waitingSince: number | undefined;
  /** The outcome the run reports, or the word for how it closed when it reports none. */
  outcome: string | undefined;
  decidedAt: number | undefined;
  closed: boolean;
};

const quoted = (value: string) =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The Visibility query for every run of a type. */
export const typeQuery = (workflowType: string) =>
  `WorkflowType = ${quoted(workflowType)}`;

/** The Visibility query for the runs of a type that are still open: the ones waiting on a decision. */
export const waitingQuery = (workflowType: string) =>
  `${typeQuery(workflowType)} AND ExecutionStatus = 'Running'`;

/** The Visibility query for the runs of a type that have closed: the decided ones. */
export const decidedQuery = (workflowType: string) =>
  `${typeQuery(workflowType)} AND ExecutionStatus != 'Running'`;

/** The query's argument: the contract's query takes none. */
export const noArguments = { encoding: 'application' as const, values: [] };

/** The word a decision takes on the wire, which the update carries. */
export const wireDecision = (outcome: Outcome) =>
  outcome === 'Approved' ? ('approved' as const) : ('rejected' as const);

/** The decision update's one argument: the version the query last reported and the decision. */
export const decisionArguments = (version: number, outcome: Outcome) => ({
  encoding: 'application' as const,
  values: [{ version, decision: wireDecision(outcome) }],
});

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** `approved` as the page says it: `Approved`. */
const outcomeOf = (decision: unknown): string | undefined =>
  decision === 'approved'
    ? 'Approved'
    : decision === 'rejected'
      ? 'Rejected'
      : undefined;

/**
 * One run as an item, from its query's answer. The answer is an object with a positive integer
 * `version`, a boolean `pending` and, once a decision is applied, a `decision` of `approved` or
 * `rejected`. An answer that is anything else leaves the run unreadable.
 */
export function itemOf(
  run: WorkflowExecution,
  answer: WirePayload[] | undefined,
  closed: {
    closed: boolean;
    status: string;
    closeTime: number | undefined;
    startTime?: number | undefined;
  },
): DomainItem {
  const base = {
    id: run.workflowId,
    runId: run.runId,
    execution: run,
    closed: closed.closed,
    summary: run.workflowId,
    waitingSince: closed.startTime,
  };
  const read = answer === undefined ? undefined : answerOf(answer);
  const body = read?.state === 'value' ? record(read.value) : undefined;
  const version = body?.version;
  const decision = body?.decision;
  if (
    body === undefined ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 1 ||
    typeof body.pending !== 'boolean' ||
    (decision !== undefined && outcomeOf(decision) === undefined)
  )
    return {
      ...base,
      readable: false,
      version: undefined,
      pending: false,
      facts: [],
      outcome: closed.closed ? closed.status : undefined,
      decidedAt: closed.closeTime,
    };
  return {
    ...base,
    readable: true,
    version,
    pending: body.pending,
    facts: [{ term: 'Version', definition: String(version) }],
    outcome: outcomeOf(decision) ?? (closed.closed ? closed.status : undefined),
    decidedAt: closed.closeTime,
  };
}

/** Whether the run still waits on a decision: open, readable and with no outcome reported. */
export const isWaiting = (item: DomainItem) =>
  !item.closed && item.outcome === undefined;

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

/** `timed-out` as the page says it: `Timed out`. */
export const statusWord = (status: string) => {
  const spaced = status.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** The word a decision's outcome takes: the contract's `approve` is `Approved`. */
export const outcomeWord = (outcome: Outcome) =>
  outcome === 'Approved' ? 'approve' : 'reject';

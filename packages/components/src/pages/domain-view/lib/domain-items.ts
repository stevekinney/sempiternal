// What the domain view says about the runs of one workflow type. Each run answers the contract's
// query with the decision it holds; the view reads that answer and nothing else about the run, and
// never guesses at a payload it cannot read.
import type { WirePayload, WorkflowExecution } from 'temporal-web';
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
  summary: string;
  reason: string | undefined;
  facts: ItemFact[];
  waitingSince: number | undefined;
  /** The outcome the run reports, or the word for how it closed when it reports none. */
  outcome: string | undefined;
  decidedAt: number | undefined;
  decidedBy: string | undefined;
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

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;
const time = (value: unknown): number | undefined => {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

function factsOf(value: unknown): ItemFact[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const fact = record(entry);
    const term = text(fact?.term);
    const definition = text(fact?.definition);
    return term === undefined || definition === undefined
      ? []
      : [{ term, definition }];
  });
}

/**
 * One run as an item, from its query's answer. The answer is an object with a `summary` and,
 * optionally, a `reason`, `facts` (term and definition pairs), `waitingSince`, `outcome`,
 * `decidedAt` and `decidedBy`. An answer that is anything else leaves the run unreadable.
 */
export function itemOf(
  run: WorkflowExecution,
  answer: WirePayload[] | undefined,
  closed: { closed: boolean; status: string; closeTime: number | undefined },
): DomainItem {
  const base = {
    id: run.workflowId,
    runId: run.runId,
    execution: run,
    closed: closed.closed,
  };
  const read = answer === undefined ? undefined : answerOf(answer);
  const body = read?.state === 'value' ? record(read.value) : undefined;
  const summary = text(body?.summary);
  if (body === undefined || summary === undefined)
    return {
      ...base,
      readable: false,
      summary: run.workflowId,
      reason: undefined,
      facts: [],
      waitingSince: undefined,
      outcome: closed.closed ? closed.status : undefined,
      decidedAt: closed.closeTime,
      decidedBy: undefined,
    };
  return {
    ...base,
    readable: true,
    summary,
    reason: text(body.reason),
    facts: factsOf(body.facts),
    waitingSince: time(body.waitingSince),
    outcome: text(body.outcome) ?? (closed.closed ? closed.status : undefined),
    decidedAt: time(body.decidedAt) ?? closed.closeTime,
    decidedBy: text(body.decidedBy),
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

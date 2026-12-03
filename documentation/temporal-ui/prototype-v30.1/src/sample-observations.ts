// Sample observations for the run pages, Executions, Attention and Connections. Each shape follows
// an operation in the toolkit's contracts (workflow.explain, workflow.result, workflow.trace,
// workflow.metadata, workflow.stack-trace, application.describe, view.*, connection.doctor), and
// every value is an example: the captured server was never asked these questions.
import { openAt, taskOpenAt } from './run-analysis';
import { duration, executions, pollers, runs, type SampleRun } from './sample';

/** The error codes an operation reports, with a plain reading of each. */
export const errorCodeText: Record<string, string> = {
  FORBIDDEN: 'The connection is not allowed to read this',
  UNAVAILABLE: 'The server did not answer',
  DEADLINE_EXCEEDED: 'The read ran out of time',
  NOT_FOUND: 'The server does not know this run',
};

// ---------------------------------------------------------------------------------------------
// workflow.explain

export type ExplainVariant = 'pending' | 'unknown' | 'partial' | 'gap' | 'unavailable' | 'paused';
export const explainVariants: { value: ExplainVariant; label: string }[] = [
  { value: 'pending', label: 'Pending work observed' },
  { value: 'unknown', label: 'Blocker unknown' },
  { value: 'partial', label: 'History partial, over the limit' },
  { value: 'gap', label: 'History partial, with a gap' },
  { value: 'unavailable', label: 'History and queue unavailable' },
  { value: 'paused', label: 'Workflow paused' },
];

export type PendingWork = { kind: 'workflow-task' | 'activity' | 'timer' | 'child-workflow' | 'nexus'; state: string; source: 'describe' | 'history'; id?: string; attempt?: number; eventId?: number };
export type ExplainHistory =
  | { state: 'complete'; eventCount: number; pages: number; lastEventId: number }
  | { state: 'partial'; reason: 'limit' | 'gap' | 'read-failed'; eventCount: number; pages: number; lastEventId: number }
  | { state: 'unavailable'; code: string };
export type ExplainQueue =
  | {
      state: 'observed';
      name: string;
      statistics: { state: 'reported'; backlog: string; age: string } | { state: 'unreported' } | { state: 'unavailable'; code: string };
      recentPollers: { state: 'reported'; count: number } | { state: 'unavailable'; code: string };
    }
  | { state: 'unavailable'; code: string };
export type Explanation = {
  summary: string;
  status: string;
  history: ExplainHistory;
  events: { eventId: number; type: string; at: number }[];
  blocking: { state: 'observed-pending-work'; work: PendingWork[] } | { state: 'unknown' | 'closed' | 'paused'; work: [] };
  taskQueue: ExplainQueue;
};

const eventFor = (sample: SampleRun, family: string, from: number) => sample.events.find((event) => event.family === family && Math.abs(event.timeMs - from) < 1);

/**
 * What `workflow.explain` could say about a run `at` milliseconds in. Pending work comes from the
 * sample's own open items, so a run with nothing open has an unknown blocker whichever variant is
 * chosen; the other variants change what the observations could reach.
 */
export function explainOpenRun(runId: string, at: number, variant: ExplainVariant, queue: string, workerPolling: boolean): Explanation {
  const sample = runs[runId];
  const seen = sample.events.filter((event) => event.timeMs <= at);
  const work: PendingWork[] = [];
  const task = taskOpenAt(sample, at);
  if (task) work.push({ kind: 'workflow-task', state: task.started !== null && task.started <= at ? 'started' : 'scheduled', source: 'describe', attempt: 1 });
  for (const item of openAt(sample, at)) {
    const event = eventFor(sample, item.kind, item.from);
    work.push({
      kind: item.kind === 'child' ? 'child-workflow' : item.kind === 'timer' ? 'timer' : 'activity',
      state: item.kind === 'activity' ? (item.startedAt !== null && item.startedAt <= at ? 'started' : 'scheduled') : 'pending',
      source: item.kind === 'activity' ? 'describe' : 'history',
      id: item.name,
      ...(item.attempt !== null && { attempt: item.attempt }),
      ...(event && { eventId: event.id }),
    });
  }
  const last = seen[seen.length - 1];
  const history = { eventCount: seen.length, pages: 1, lastEventId: last?.id ?? 1 };
  const events = seen.slice(-4).map((event) => ({ eventId: event.id, type: event.type, at: event.timeMs }));
  const statistics = workerPolling ? ({ state: 'reported', backlog: '0', age: '0 s' } as const) : ({ state: 'reported', backlog: '3', age: '41 s' } as const);
  const observedQueue: ExplainQueue = {
    state: 'observed',
    name: queue,
    statistics,
    recentPollers: { state: 'reported', count: workerPolling ? pollers.length : 0 },
  };

  if (variant === 'paused') {
    return { summary: 'Paused. A person paused this run, so Temporal schedules no new Workflow Tasks until it is resumed.', status: 'Paused', history: { state: 'complete', ...history }, events, blocking: { state: 'paused', work: [] }, taskQueue: observedQueue };
  }
  if (variant === 'unavailable') {
    return {
      summary: 'Running. History could not be read, so this summary rests on Describe alone.',
      status: 'Running',
      history: { state: 'unavailable', code: 'FORBIDDEN' },
      events: [],
      blocking: work.length ? { state: 'observed-pending-work', work: work.map((item) => ({ ...item, source: 'describe' as const, eventId: undefined })) } : { state: 'unknown', work: [] },
      taskQueue: { state: 'unavailable', code: 'FORBIDDEN' },
    };
  }
  const base = variant === 'unknown' ? [] : work;
  const blocking: Explanation['blocking'] = base.length ? { state: 'observed-pending-work', work: base } : { state: 'unknown', work: [] };
  const unknownQueue: ExplainQueue = { ...observedQueue, statistics: { state: 'unreported' } } as ExplainQueue;
  const open = base[0];
  const summary = open
    ? `Running for ${duration(at)}. Pending: ${open.kind.replace('-', ' ')}${open.id ? ` ${open.id}` : ''}${base.length > 1 ? `, and ${base.length - 1} more` : ''}.`
    : `Running for ${duration(at)}. The observations leave the blocker unknown.`;
  const partialHistory: ExplainHistory | undefined =
    variant === 'partial'
      ? { state: 'partial', reason: 'limit', ...history, eventCount: 500, pages: 5 }
      : variant === 'gap'
        ? { state: 'partial', reason: 'gap', ...history, pages: 2 }
        : undefined;
  return {
    summary: partialHistory ? `${summary} Only part of the History was read, so earlier transitions may be missing.` : summary,
    status: 'Running',
    history: partialHistory ?? { state: 'complete', ...history },
    events,
    blocking,
    taskQueue: variant === 'unknown' ? unknownQueue : observedQueue,
  };
}

export const partialReasonText: Record<'limit' | 'gap' | 'read-failed', string> = {
  limit: 'The read stopped at its event limit. Later events exist that this explanation did not see.',
  gap: 'A page of History was missing between two pages that were read.',
  'read-failed': 'A page of History could not be read, so the rest was not sampled.',
};

export const pendingKindText: Record<PendingWork['kind'], string> = {
  'workflow-task': 'Workflow task',
  activity: 'Activity',
  timer: 'Timer',
  'child-workflow': 'Child workflow',
  nexus: 'Nexus operation',
};

// ---------------------------------------------------------------------------------------------
// workflow.result

export const retryStates = [
  { value: 'unspecified', text: 'The server recorded no retry state.' },
  { value: 'in-progress', text: 'A retry was still under way when the run closed.' },
  { value: 'non-retryable-failure', text: 'The failure was marked non-retryable, so no retry was attempted.' },
  { value: 'timeout', text: 'A timeout ended the retries.' },
  { value: 'maximum-attempts-reached', text: 'The retry policy allowed no more attempts.' },
  { value: 'retry-policy-not-set', text: 'No retry policy applied, so the run did not retry.' },
  { value: 'internal-server-error', text: 'The server hit an internal error while deciding to retry.' },
  { value: 'cancel-requested', text: 'A cancellation request stopped the retries.' },
  { value: 'unknown', text: 'The server reported a retry state this toolkit does not name; the code is kept beside it.' },
] as const;
export type RetryState = (typeof retryStates)[number]['value'];
export type ResultStatus = 'completed' | 'failed' | 'timed-out' | 'canceled' | 'terminated' | 'continued-as-new';
export type ClosedResult = {
  status: ResultStatus;
  eventId: number;
  retryState?: RetryState;
  retryStateCode?: number;
  failure?: string;
  reason?: string;
  next?: { workflowId: string; runId: string };
};
export const resultStatuses: { value: ResultStatus; label: string; carries: string }[] = [
  { value: 'completed', label: 'Completed', carries: 'The encoded result payloads' },
  { value: 'failed', label: 'Failed', carries: 'The failure, a retry state, and a next run when the run was retried' },
  { value: 'timed-out', label: 'Timed out', carries: 'A retry state, and a next run when the run was retried' },
  { value: 'canceled', label: 'Canceled', carries: 'The cancellation details' },
  { value: 'terminated', label: 'Terminated', carries: 'The reason and details given by whoever terminated it' },
  { value: 'continued-as-new', label: 'Continued as new', carries: 'The run it continued into' },
];

const statusOf: Record<string, ResultStatus> = { Completed: 'completed', Failed: 'failed', 'Timed out': 'timed-out', Canceled: 'canceled', Terminated: 'terminated', 'Continued as new': 'continued-as-new' };
const retryCode = (state: RetryState) => retryStates.findIndex((item) => item.value === state);

/** What `workflow.result` returned for a captured run, or for an example outcome chosen over it. */
export function resultOf(runId: string, status?: ResultStatus): ClosedResult {
  const sample = runs[runId];
  const eventId = sample.events[sample.events.length - 1].id;
  const chosen = status ?? statusOf[sample.status] ?? 'completed';
  switch (chosen) {
    case 'failed':
      return { status: chosen, eventId, failure: 'Card declined', retryState: 'retry-policy-not-set', retryStateCode: retryCode('retry-policy-not-set') };
    case 'timed-out':
      return { status: chosen, eventId, retryState: 'timeout', retryStateCode: retryCode('timeout') };
    case 'canceled':
      return { status: chosen, eventId };
    case 'terminated':
      return { status: chosen, eventId, reason: 'Stuck waiting on an approval that was withdrawn' };
    case 'continued-as-new':
      return { status: chosen, eventId, next: { workflowId: sample.workflowId, runId: nextRunOf(runId) } };
    default:
      return { status: chosen, eventId };
  }
}

const chainRuns = executions.filter((item) => item.group === 'Entity chain');
function nextRunOf(runId: string): string {
  const at = chainRuns.findIndex((item) => item.runId === runId);
  return at >= 0 && chainRuns[at + 1] ? chainRuns[at + 1].runId : '0e2b7c41-5a3d-4f08-9d6e-1b7a4c93e5f2';
}
/** The runs `followRuns` would pass through from this run, ending at the one that is not continued. */
export function followedRuns(runId: string) {
  const at = chainRuns.findIndex((item) => item.runId === runId);
  return at >= 0 ? chainRuns.slice(at + 1) : [];
}

// ---------------------------------------------------------------------------------------------
// workflow.trace

export type TraceLimit = 'default' | 'wide' | 'tight';
export const traceLimits: Record<TraceLimit, { maxRuns: number; maxEventsPerRun: number; label: string }> = {
  default: { maxRuns: 8, maxEventsPerRun: 500, label: 'The default: 8 runs, 500 events each' },
  wide: { maxRuns: 32, maxEventsPerRun: 500, label: 'Wider: 32 runs' },
  tight: { maxRuns: 8, maxEventsPerRun: 10, label: 'Tighter: 10 events per run' },
};
export type TraceNode = { runId: string; history: 'complete' | 'partial' | 'unavailable'; inspectedEvents: number };
export type TraceEdge = { relation: 'parent-child' | 'successor'; fromWorkflowId: string; fromRunId: string; toWorkflowId: string; toRunId: string; observedIn: string; eventId: number; example?: boolean };

/** The trace of the account chain, rooted at its newest run and walking back through each successor. */
export function traceChain(limit: TraceLimit) {
  const { maxRuns, maxEventsPerRun } = traceLimits[limit];
  const inspected = chainRuns.slice(-maxRuns);
  const nodes: TraceNode[] = inspected.map((item) => ({ runId: item.runId, history: item.events > maxEventsPerRun ? 'partial' : 'complete', inspectedEvents: Math.min(item.events, maxEventsPerRun) }));
  const edges: TraceEdge[] = [];
  chainRuns.forEach((item, index) => {
    const previous = chainRuns[index - 1];
    if (!previous) return;
    const previousNode = nodes.find((node) => node.runId === previous.runId);
    // A successor edge is read from the closing event of the run that continued, when that run was
    // read to its end, and otherwise from the first event of the run it started.
    const fromClosing = previousNode && previousNode.history === 'complete';
    if (!nodes.some((node) => node.runId === item.runId) && !fromClosing) return;
    edges.push({
      relation: 'successor',
      fromWorkflowId: previous.workflowId,
      fromRunId: previous.runId,
      toWorkflowId: item.workflowId,
      toRunId: item.runId,
      observedIn: fromClosing ? previous.runId : item.runId,
      eventId: fromClosing ? previous.events : 1,
    });
  });
  const partial = nodes.length < chainRuns.length || nodes.some((node) => node.history !== 'complete');
  const notReached = chainRuns.length - nodes.length;
  return { rootRunId: chainRuns[chainRuns.length - 1].runId, nodes, edges, partial, notReached, limits: { maxRuns, maxEventsPerRun } };
}
/** An example parent and child edge, because the captured chain started no child. */
export const exampleChildEdge: TraceEdge = {
  relation: 'parent-child',
  fromWorkflowId: 'account-mwocumce',
  fromRunId: chainRuns[4]?.runId ?? '',
  toWorkflowId: 'statement-mwocumce-04',
  toRunId: '7c1d90b2-3e4f-4a85-b6d7-2f0e8a91c3d4',
  observedIn: chainRuns[4]?.runId ?? '',
  eventId: 5,
  example: true,
};

// ---------------------------------------------------------------------------------------------
// workflow.metadata and workflow.stack-trace

export type MetadataHandler = { kind: 'signal' | 'query' | 'update'; name: string; description?: string };
/** What the `__temporal_workflow_metadata` Query listed. Only a worker can answer it. */
export function metadataHandlers(runId: string): MetadataHandler[] {
  if (runId === 'pop-ord-003') {
    return [
      { kind: 'query', name: 'status', description: 'The order\'s status and who decided it' },
      { kind: 'signal', name: 'approve', description: 'A manager approves the order' },
      { kind: 'signal', name: 'reject', description: 'A manager rejects the order' },
    ];
  }
  return [
    { kind: 'query', name: 'progress', description: 'How far the run has got' },
    { kind: 'signal', name: 'nudge' },
  ];
}
export const metadataRejection = {
  state: 'rejected' as const,
  message: 'The worker rejected the query __temporal_workflow_metadata: this SDK build does not register it',
};

export const stackTraceText = {
  standard: `Workflow stack trace
  at awaitActivity (workflow/order.ts:48:12)
  at order (workflow/order.ts:31:5)
  waiting on: activity chargeCard`,
  rejected: {
    enhanced: 'The worker rejected the query __enhanced_stack_trace: the SDK on build 2026.11.13 does not support the enhanced stack.',
  },
};

// ---------------------------------------------------------------------------------------------
// application.describe

export type StartField = { name: string; label: string; type: 'text' | 'number'; pattern?: string; example: string };
export type DeclaredMessage = { kind: 'signal' | 'query' | 'update'; name: string; description?: string; field?: StartField };
export type DeclaredWorkflow = { workflowType: string; taskQueues: string[]; description: string; startFields: StartField[]; hasResult: boolean; messages: DeclaredMessage[] };
export const manifest = {
  provenance: 'project-declared' as const,
  version: 1,
  revision: '2026.11.13-a41c9e2',
  source: 'orders-operator.mjs',
  namespace: 'default',
  workflows: [
    {
      workflowType: 'order',
      taskQueues: ['orders'],
      description: 'Takes one order from payment to delivery',
      startFields: [
        { name: 'orderId', label: 'Order ID', type: 'text', pattern: '^ord-[0-9]+$', example: 'ord-064' },
        { name: 'customerId', label: 'Customer ID', type: 'text', example: 'cus-2291' },
        { name: 'total', label: 'Total in dollars', type: 'number', example: '412.50' },
      ],
      hasResult: true,
      messages: [
        { kind: 'query', name: 'status', description: 'The order\'s status and who decided it' },
        { kind: 'signal', name: 'approve', description: 'A manager approves the order', field: { name: 'approvedBy', label: 'Approved by', type: 'text', pattern: '^[a-z][a-z-]{2,31}$', example: 'dana' } },
        { kind: 'signal', name: 'reject', description: 'A manager rejects the order', field: { name: 'rejectedBy', label: 'Rejected by', type: 'text', pattern: '^[a-z][a-z-]{2,31}$', example: 'dana' } },
      ],
    },
    {
      workflowType: 'subscription',
      taskQueues: ['billing', 'billing-eu'],
      description: 'Bills one subscription each period',
      startFields: [
        { name: 'subscriptionId', label: 'Subscription ID', type: 'text', pattern: '^sub-[0-9]+$', example: 'sub-1180' },
        { name: 'periodDays', label: 'Days in a period', type: 'number', example: '30' },
      ],
      hasResult: false,
      messages: [{ kind: 'signal', name: 'reprice', description: 'Change the price from the next period' }],
    },
    {
      workflowType: 'reconcile',
      taskQueues: ['orders'],
      description: 'Compares the ledger with the payment processor',
      startFields: [{ name: 'day', label: 'Day to reconcile', type: 'text', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', example: '2026-11-20' }],
      hasResult: true,
      messages: [],
    },
  ] satisfies DeclaredWorkflow[],
};

/** Returns a plain sentence for the first problem in a value, or undefined when it passes. */
export function checkField(field: StartField, value: string): string | undefined {
  const text = value.trim();
  if (!text) return `${field.name} is required`;
  if (field.type === 'number' && !Number.isFinite(Number(text))) return `${field.name} must be a number`;
  if (field.pattern && !new RegExp(field.pattern).test(text)) return `${field.name} must match ${field.pattern}`;
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// view.* and typed filters

export type ViewSample = { name: string; query: string; sinceSeconds?: number; builtIn: boolean };
export const builtInViews: ViewSample[] = [
  { name: 'recent-failures', query: "ExecutionStatus = 'Failed'", sinceSeconds: 86_400, builtIn: true },
  { name: 'task-issues', query: "ExecutionStatus = 'Running' AND TemporalReportedProblems IS NOT NULL", builtIn: true },
];
/** The views a person saved in this session. Shared by Executions and Attention, and kept in memory only. */
export const savedViews: ViewSample[] = [];
export const hostViews = { configured: true };
/** The moment a view run reports as `asOf`, which a continuation must send back. */
export const viewAsOf = Date.parse('2026-11-20T21:45:00Z');
export const windowChoices = [
  { value: '', label: 'No window' },
  { value: '3600', label: 'The last hour' },
  { value: '86400', label: 'The last day' },
  { value: '604800', label: 'The last 7 days' },
];
export const windowText = (seconds: number | undefined) => (!seconds ? 'no window' : seconds % 86_400 === 0 ? `the last ${seconds / 86_400 === 1 ? 'day' : `${seconds / 86_400} days`}` : seconds === 3600 ? 'the last hour' : `the last ${seconds} seconds`);
export const viewNamePattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The query a view runs: its predicate, narrowed to a relative window on Start Time. */
export function effectiveQuery(view: ViewSample): string {
  if (!view.sinceSeconds) return view.query;
  return `(${view.query}) AND StartTime > '${new Date(viewAsOf - view.sinceSeconds * 1000).toISOString().replace('.000Z', 'Z')}'`;
}

export type AttributeType = 'text' | 'keyword' | 'integer' | 'double' | 'boolean' | 'datetime' | 'keyword-list' | 'unknown';
export const attributeTypes: { name: string; type: AttributeType; scope: string }[] = [
  { name: 'WorkflowType', type: 'keyword', scope: 'System' },
  { name: 'ExecutionStatus', type: 'keyword', scope: 'System' },
  { name: 'StartTime', type: 'datetime', scope: 'System' },
  { name: 'HistoryLength', type: 'integer', scope: 'System' },
  { name: 'BuildIds', type: 'keyword-list', scope: 'System' },
  { name: 'CustomerId', type: 'keyword', scope: 'This namespace' },
  { name: 'OrderTotal', type: 'double', scope: 'This namespace' },
  { name: 'Region', type: 'keyword', scope: 'This namespace' },
  { name: 'OrderNotes', type: 'text', scope: 'This namespace' },
  { name: 'IsVip', type: 'boolean', scope: 'This namespace' },
  { name: 'LegacyFlag', type: 'unknown', scope: 'This namespace' },
];
export const typeLabel: Record<AttributeType, string> = {
  text: 'Text',
  keyword: 'Keyword',
  integer: 'Integer',
  double: 'Double',
  boolean: 'Boolean',
  datetime: 'Datetime',
  'keyword-list': 'Keyword list',
  unknown: 'Unknown type',
};
export type Operator = { value: string; label: string; needs: 'one' | 'two' | 'list' | 'none' };
const op = (value: string, label: string, needs: Operator['needs'] = 'one'): Operator => ({ value, label, needs });
const nulls = [op('IS NULL', 'is not set', 'none'), op('IS NOT NULL', 'is set', 'none')];
export const operatorsByType: Record<AttributeType, Operator[]> = {
  keyword: [op('=', 'is'), op('!=', 'is not'), op('IN', 'is one of', 'list'), op('NOT IN', 'is none of', 'list'), op('STARTS_WITH', 'starts with'), ...nulls],
  text: [op('=', 'has the words'), op('!=', 'does not have the words'), ...nulls],
  integer: [op('=', 'equals'), op('!=', 'does not equal'), op('>', 'is above'), op('>=', 'is at least'), op('<', 'is below'), op('<=', 'is at most'), op('BETWEEN', 'is between', 'two'), op('IN', 'is one of', 'list'), ...nulls],
  double: [op('=', 'equals'), op('!=', 'does not equal'), op('>', 'is above'), op('>=', 'is at least'), op('<', 'is below'), op('<=', 'is at most'), op('BETWEEN', 'is between', 'two'), ...nulls],
  boolean: [op('=', 'is'), op('!=', 'is not'), ...nulls],
  datetime: [op('>', 'is after'), op('>=', 'is at or after'), op('<', 'is before'), op('<=', 'is at or before'), op('BETWEEN', 'is between', 'two'), op('=', 'is exactly'), ...nulls],
  'keyword-list': [op('IN', 'includes one of', 'list'), op('NOT IN', 'includes none of', 'list'), ...nulls],
  unknown: [op('=', 'is'), op('!=', 'is not')],
};
export const valueHint: Record<AttributeType, string> = {
  text: 'Words to find, such as late delivery',
  keyword: 'An exact value, such as eu-west',
  integer: 'A whole number, such as 100',
  double: 'A number, such as 400.50',
  boolean: 'true or false',
  datetime: 'A time, such as 2026-11-19T00:00:00Z',
  'keyword-list': 'A value in the list, such as 2026.11.13',
  unknown: 'Sent exactly as written',
};
const quote = (type: AttributeType, value: string) => (type === 'integer' || type === 'double' || type === 'boolean' ? value.trim() : `'${value.trim().replace(/'/g, "\\'")}'`);
/** The Visibility predicate for one attribute, operator and value; undefined while a value is missing. */
export function clause(name: string, type: AttributeType, operator: Operator, first: string, second: string): string | undefined {
  if (operator.needs === 'none') return `${name} ${operator.value}`;
  if (!first.trim()) return undefined;
  if (operator.needs === 'two') return second.trim() ? `${name} BETWEEN ${quote(type, first)} AND ${quote(type, second)}` : undefined;
  if (operator.needs === 'list') {
    const parts = first.split(',').map((part) => part.trim()).filter(Boolean);
    return parts.length ? `${name} ${operator.value} (${parts.map((part) => quote(type, part)).join(', ')})` : undefined;
  }
  return `${name} ${operator.value} ${quote(type, first)}`;
}

// ---------------------------------------------------------------------------------------------
// connection.doctor and connection profiles

export type DoctorStatus = 'pass' | 'fail' | 'skip';
export type DoctorCheck = { status: DoctorStatus; message: string; code?: string };
export type DoctorReport = { ok: boolean; checks: Record<'connectivity' | 'tls' | 'auth' | 'namespace' | 'codec', DoctorCheck> };
export const doctorChecks = [
  { key: 'connectivity', label: 'Connectivity', reads: 'Reaches the address over the network' },
  { key: 'tls', label: 'TLS', reads: 'Verifies the server certificate and any client certificate' },
  { key: 'auth', label: 'Authentication', reads: 'Makes a read-only call with the profile credential' },
  { key: 'namespace', label: 'Namespace', reads: 'Reads the namespace the profile names' },
  { key: 'codec', label: 'Codec', reads: 'Sends a synthetic payload through the codec endpoint' },
] as const;

export type Profile = {
  id: string;
  name: string;
  address: string;
  namespace: string;
  tls: boolean;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  tlsCaPath?: string;
  tlsServerName?: string;
  codecEndpoint?: string;
  credential?: { kind: 'OIDC session file' | 'Bearer token file'; path: string };
  doctor: DoctorReport;
};
export const profilesFile = '~/Library/Application Support/temporal-toolkit/profiles.json';
export const profiles: Profile[] = [
  {
    id: 'local',
    name: 'development',
    address: '127.0.0.1:7233',
    namespace: 'default',
    tls: false,
    codecEndpoint: 'http://127.0.0.1:8081',
    doctor: {
      ok: true,
      checks: {
        connectivity: { status: 'pass', message: 'Connected to 127.0.0.1:7233 in 4 ms' },
        tls: { status: 'skip', message: 'TLS is off for this profile', code: 'tls-disabled' },
        auth: { status: 'skip', message: 'The profile has no credential' },
        namespace: { status: 'pass', message: 'Read namespace default' },
        codec: { status: 'pass', message: 'A synthetic payload survived encode and decode' },
      },
    },
  },
  {
    id: 'staging',
    name: 'staging',
    address: 'temporal.staging.internal:7233',
    namespace: 'orders',
    tls: true,
    tlsCertPath: './certs/staging-client.pem',
    tlsKeyPath: './certs/staging-client.key',
    tlsCaPath: './certs/internal-ca.pem',
    tlsServerName: 'temporal.staging.example.test',
    codecEndpoint: 'https://codec.staging.internal',
    credential: { kind: 'Bearer token file', path: './staging-token' },
    doctor: {
      ok: false,
      checks: {
        connectivity: { status: 'pass', message: 'Connected to temporal.staging.internal:7233 in 38 ms' },
        tls: { status: 'fail', message: 'The server rejected the client certificate: it expired on Nov 18', code: 'tls-client-certificate-expired' },
        auth: { status: 'skip', message: 'Skipped because the TLS check failed' },
        namespace: { status: 'skip', message: 'Skipped because the TLS check failed' },
        codec: { status: 'skip', message: 'Skipped because the TLS check failed' },
      },
    },
  },
  {
    id: 'work',
    name: 'work',
    address: 'temporal.example.com:7233',
    namespace: 'orders',
    tls: true,
    codecEndpoint: undefined,
    credential: { kind: 'OIDC session file', path: './work-session.json' },
    doctor: {
      ok: false,
      checks: {
        connectivity: { status: 'pass', message: 'Connected to temporal.example.com:7233 in 61 ms' },
        tls: { status: 'pass', message: 'The server certificate verified against the system trust store' },
        auth: { status: 'fail', message: 'The session expired and could not refresh. Run temporal auth login --profile work', code: 'oidc-session-expired' },
        namespace: { status: 'skip', message: 'Skipped because authentication failed' },
        codec: { status: 'skip', message: 'The profile sets no codec endpoint' },
      },
    },
  },
];
export const failingCheck = (report: DoctorReport) => doctorChecks.find((item) => report.checks[item.key].status === 'fail');

// Sample plans, receipts and journal rows. Every value is an example shaped like the toolkit's
// contracts: operation plans (operation-plans.ts), reset plans (reset-plans.ts) and Workflow start
// receipts (operator-receipts.ts). Nothing here was read from a server.
import { resetRunId } from './sample';

export type Selection =
  | { type: 'exact'; count: number }
  | { type: 'frozen-query'; count: number; query: string }
  | { type: 'live-query'; query: string };

export type PlanSample = {
  /** The planned command, such as `namespace.delete`. `workflow.reset` is the reset plan. */
  operation: string;
  title: string;
  /** The resource the title names, so a page can set it in monospace. */
  target: string;
  /** What the person is deciding to do, as the page's own button says it. */
  action: string;
  selection: Selection;
  /** The evidence the plan was prepared against. */
  preconditions: { label: string; value: string; code?: boolean }[];
  /** What happens if the plan is applied. */
  effects: string[];
  /** Strings the plan itself carries: what the review cannot promise. */
  limitations: string[];
  /** True only for the command that sends the reviewed version to Temporal. */
  nativeRecheck: boolean;
  digest: string;
  preparedAt: string;
  expiresAt: string;
  /** What Temporal shows once the command is through, written as an observation. */
  observed: { label: string; detail: string };
  /** A reset plan also says what it guarantees and what it does not know. */
  guaranteed?: string[];
  unknown?: string[];
};

/** Not a real hash: a stable 64-character hex string, so each example plan has its own digest. */
export function exampleDigest(seed: string) {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619) >>> 0;
  let out = '';
  for (let round = 0; out.length < 64; round += 1) {
    hash = Math.imul(hash ^ (hash >>> 15) ^ round, 2246822519) >>> 0;
    out += hash.toString(16).padStart(8, '0');
  }
  return out;
}

/** Plans live five minutes; `generation` moves the example clock when a plan is prepared again. */
export function planWindow(generation: number) {
  const minute = 42 + generation * 3;
  const at = (offset: number) => `9:${String(minute + offset).padStart(2, '0')} PM`;
  return { preparedAt: at(0), expiresAt: at(5) };
}

type Entry = {
  /** The planned command when the catalog key is a variant of it, such as a trigger, which is a `schedule.patch`. */
  operation?: string;
  title: (target: string) => string;
  action: string;
  evidence: (target: string) => PlanSample['preconditions'];
  effects: (target: string) => string[];
  limitations?: string[];
  observed: (target: string) => PlanSample['observed'];
};

const resource = (target: string, extra: PlanSample['preconditions'] = []) => [{ label: 'Resource', value: target, code: true }, ...extra];
const gone = (target: string) => ({ label: 'Seen in Temporal', detail: `Temporal no longer lists ${target}` });

const catalog: Record<string, Entry> = {
  'workflow.terminate': {
    title: (t) => `Terminate workflow ${t}`,
    action: 'Terminate',
    evidence: (t) => resource(`workflow ${t}`, [{ label: 'State', value: 'Running' }]),
    effects: () => ['Closes the run now as Terminated. Its code gets no chance to clean up.', 'Open activities and child workflows are left to their own timeouts and parent-close policies.'],
    limitations: ['A plan carries a reason and the run. Termination detail payloads need the direct command.'],
    observed: (t) => ({ label: 'Seen in history', detail: `Temporal shows ${t} closed as Terminated` }),
  },
  'workflow.delete': {
    title: (t) => `Delete the closed run of ${t}`,
    action: 'Delete',
    evidence: (t) => resource(`workflow ${t}`, [{ label: 'State', value: 'Closed' }]),
    effects: () => ['Removes this exact run and its history, which cannot be restored. Export it first to replay it later.', 'A newer run with the same workflow ID is kept.', 'Visibility can keep listing the run for a short while after the delete.'],
    limitations: ['Temporal deletes only a run with a confirmed terminal status, so apply rechecks that the run is still closed.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal no longer returns this run of ${t}` }),
  },
  'workflow.request-cancellation': {
    title: (t) => `Request cancellation of workflow ${t}`,
    action: 'Request cancellation',
    evidence: (t) => resource(`workflow ${t}`, [{ label: 'State', value: 'Running' }]),
    effects: () => ['Records a cancellation request. The workflow sees it as an error at its next await and decides what to do.'],
    observed: () => ({ label: 'Seen in history', detail: 'Temporal shows a cancellation request in the history' }),
  },
  'batch.start': {
    title: () => 'Start a batch',
    action: 'Start batch',
    evidence: (t) => resource(`batch job ${t}`),
    effects: () => ['Starts a batch job that terminates each selected run.', 'Each run is handled on its own, so some can succeed while others fail.'],
    observed: () => ({ label: 'Seen in Temporal', detail: 'Temporal lists the batch job as running' }),
  },
  'batch.stop': {
    title: (t) => `Stop batch ${t}`,
    action: 'Stop batch',
    evidence: (t) => resource(`batch job ${t}`, [{ label: 'State', value: 'Running' }]),
    effects: () => ['Asks Temporal to stop the job. Runs already handled stay handled.'],
    limitations: ['The job must still be running when the plan is applied.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows batch ${t} as no longer running` }),
  },
  'standalone-activity.cancel': {
    title: (t) => `Request cancellation of standalone activity ${t}`,
    action: 'Request cancellation',
    evidence: (t) => resource(`standalone activity ${t}`, [{ label: 'State', value: 'Retrying' }]),
    effects: () => ['Asks the activity to stop. A worker that heartbeats sees the request; one that does not finds out at its next attempt.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows a cancellation request on ${t}` }),
  },
  'standalone-activity.terminate': {
    title: (t) => `Terminate standalone activity ${t}`,
    action: 'Terminate',
    evidence: (t) => resource(`standalone activity ${t}`, [{ label: 'State', value: 'Retrying' }]),
    effects: () => ['Closes the activity now. No further attempts start, and a running attempt is not interrupted until it reports.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows ${t} closed as Terminated` }),
  },
  'standalone-activity.delete': {
    title: (t) => `Delete standalone activity ${t}`,
    action: 'Delete',
    evidence: (t) => resource(`standalone activity ${t}`, [{ label: 'State', value: 'Closed' }]),
    effects: () => ['Removes the closed activity and its recorded input, attempts and result, which cannot be restored.'],
    observed: gone,
  },
  'standalone-activity.reset': {
    title: (t) => `Reset standalone activity ${t}`,
    action: 'Reset',
    evidence: (t) => resource(`standalone activity ${t}`, [{ label: 'State', value: 'Retrying' }]),
    effects: () => ['Starts its attempts over from attempt 1, keeping the same input.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows ${t} on attempt 1` }),
  },
  'standalone-nexus.cancel': {
    title: (t) => `Request cancellation of standalone Nexus operation ${t}`,
    action: 'Request cancellation',
    evidence: (t) => resource(`standalone Nexus operation ${t}`, [{ label: 'State', value: 'Started' }]),
    effects: () => ['Asks the handler to stop the operation. The handler decides how.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows a cancellation request on ${t}` }),
  },
  'standalone-nexus.terminate': {
    title: (t) => `Terminate standalone Nexus operation ${t}`,
    action: 'Terminate',
    evidence: (t) => resource(`standalone Nexus operation ${t}`, [{ label: 'State', value: 'Started' }]),
    effects: () => ['Closes the operation now, without waiting for the handler.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows ${t} closed as Terminated` }),
  },
  'standalone-nexus.delete': {
    title: (t) => `Delete standalone Nexus operation ${t}`,
    action: 'Delete',
    evidence: (t) => resource(`standalone Nexus operation ${t}`, [{ label: 'State', value: 'Completed' }]),
    effects: () => ['Removes the completed operation with its input and result, which cannot be restored.'],
    observed: gone,
  },
  'schedule.delete': {
    title: (t) => `Delete schedule ${t}`,
    action: 'Delete schedule',
    evidence: (t) => resource(`schedule ${t}`, []),
    effects: () => ['Cannot be undone. Stops all future starts. Runs it already started keep going.'],
    observed: gone,
  },
  'schedule.patch': {
    title: (t) => `Backfill schedule ${t}`,
    action: 'Backfill',
    evidence: (t) => resource(`schedule ${t}`, [{ label: 'Estimated actions', value: '24' }]),
    effects: () => ['Starts the runs the schedule would have started in the window you chose, as if they were due now.'],
    limitations: ['The action count is an estimate from the calendar. Temporal decides which times are due when it applies the patch.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal lists new runs started by ${t}` }),
  },
  'schedule.patch:trigger': {
    operation: 'schedule.patch',
    title: (t) => `Trigger schedule ${t} now`,
    action: 'Trigger now',
    evidence: (t) => resource(`schedule ${t}`, []),
    effects: () => ['Starts one run now, as if the schedule were due. The next scheduled run is not moved.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal lists a new run started by ${t}` }),
  },
  'schedule.patch:pause': {
    operation: 'schedule.patch',
    title: (t) => `Pause schedule ${t}`,
    action: 'Pause',
    evidence: (t) => resource(`schedule ${t}`, [{ label: 'State', value: 'Active' }]),
    effects: () => ['Stops new starts until it is resumed. Runs it already started keep going.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows ${t} as paused` }),
  },
  'schedule.patch:resume': {
    operation: 'schedule.patch',
    title: (t) => `Resume schedule ${t}`,
    action: 'Resume',
    evidence: (t) => resource(`schedule ${t}`, [{ label: 'State', value: 'Paused' }]),
    effects: () => ['Starts it on its calendar again. Times it missed while paused are not started unless you backfill them.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows ${t} as active` }),
  },
  'namespace.delete': {
    title: (t) => `Delete namespace ${t}`,
    action: 'Delete namespace',
    evidence: (t) => resource(`namespace ${t}`, [{ label: 'State', value: 'Registered' }]),
    effects: (t) => [`Removes ${t} and, after the deletion runs, every workflow, schedule and history in it.`, 'This cannot be undone.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal shows ${t} as Deleting` }),
  },
  'namespace.remove-search-attributes': {
    title: (t) => `Remove search attribute ${t}`,
    action: 'Remove attribute',
    evidence: (t) => resource(`custom Search Attribute ${t}`),
    effects: (t) => [`Removes ${t} from this namespace's registry. Queries that name it stop working.`, 'Values already stored on runs are not rewritten.'],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal's registry no longer lists ${t}` }),
  },
  'workflow-rule.delete': {
    title: (t) => `Delete workflow rule ${t}`,
    action: 'Delete rule',
    evidence: (t) => resource(`workflow rule ${t}`),
    effects: () => ['Stops the rule from matching future activity failures. Activities it already paused stay paused.'],
    observed: gone,
  },
  'nexus-endpoint.delete': {
    title: (t) => `Delete Nexus endpoint ${t}`,
    action: 'Delete endpoint',
    evidence: (t) => resource(`Nexus endpoint ${t}`, []),
    effects: () => ['Removes the endpoint. Calls to it fail from then on.', 'Temporal checks the version you reviewed and refuses the delete if the endpoint changed since.'],
    observed: gone,
  },
  'deployment.delete': {
    title: (t) => `Delete deployment ${t}`,
    action: 'Delete deployment',
    evidence: (t) => resource(`Worker Deployment ${t}`, [{ label: 'Drainage', value: '1 version still draining' }]),
    effects: () => ['Removes the deployment and its routing.'],
    observed: gone,
  },
  'deployment.delete-version': {
    title: (t) => `Delete version ${t}`,
    action: 'Delete version',
    evidence: (t) => resource(`build ${t} of orders`, [{ label: 'Drainage', value: 'Drained Nov 15' }]),
    effects: (t) => [`Removes build ${t} from the deployment.`],
    observed: (t) => ({ label: 'Seen in Temporal', detail: `Temporal no longer lists build ${t}` }),
  },
  'cluster.remove': {
    title: (t) => `Remove cluster ${t}`,
    action: 'Remove cluster',
    evidence: (t) => resource(`cluster connection ${t}`, [{ label: 'State', value: 'Connected' }]),
    effects: () => ['Removes the connection. Replication to and from that cluster stops.'],
    observed: gone,
  },
};

export function samplePlan(operation: string, target: string, options: { selection?: Selection; generation?: number; /** Evidence the page read, replacing the entry's own rows after the resource. */ evidence?: PlanSample['preconditions']; /** What the page knows about the effect, added to the entry's own lines. */ effects?: string[]; limitations?: string[]; title?: string } = {}): PlanSample {
  const entry = catalog[operation];
  if (!entry) throw new Error(`No sample plan for ${operation}`);
  const generation = options.generation ?? 0;
  const base = entry.evidence(target);
  return {
    operation: entry.operation ?? operation,
    title: options.title ?? entry.title(target),
    target,
    action: entry.action,
    selection: options.selection ?? { type: 'exact', count: 1 },
    preconditions: options.evidence ? [...base.filter((item) => item.label === 'Resource'), ...options.evidence] : base,
    effects: options.effects ? [...options.effects] : entry.effects(target),
    limitations: options.limitations ?? entry.limitations ?? [],
    nativeRecheck: operation === 'nexus-endpoint.delete',
    digest: exampleDigest(`${operation}:${target}:${generation}`),
    ...planWindow(generation),
    observed: entry.observed(target),
  };
}

/** The reset plan's fixed errors, from the toolkit. */
export const resetErrors = {
  changed: 'The Workflow state changed after the plan was prepared.',
  expired: 'The reset plan expired during validation.',
};
/** The plan's fixed errors, from the toolkit. */
export const planErrors = {
  changed: 'The reviewed state changed before apply.',
  expired: 'The plan expired during validation.',
  notRunning: 'The reviewed batch job must be running.',
  tooLarge: 'The query exceeds the bounded batch review. Narrow the query or explicitly review it as a live query.',
  noRuns: 'The query selected no exact runs.',
};

/** Queries to try in the batch review, each standing for one outcome of freezing. */
export const batchQueries = [
  { value: 'narrow', label: 'Stuck approvals', query: "WorkflowType = 'order' AND ExecutionStatus = 'Running' AND StartTime < '2026-11-19'", frozen: 60 },
  { value: 'broad', label: 'Every running order', query: "WorkflowType = 'order' AND ExecutionStatus = 'Running'", frozen: null },
  { value: 'none', label: 'Running before 2025', query: "WorkflowType = 'order' AND ExecutionStatus = 'Running' AND StartTime < '2025-01-01'", frozen: 0 },
];

/** Search Attribute types as the toolkit names them. Anything the server reports that the toolkit does not know is `unknown`. */
export type SearchAttributeType = 'text' | 'keyword' | 'integer' | 'double' | 'boolean' | 'datetime' | 'keyword-list' | 'unknown';
export const customSearchAttributes: { name: string; type: SearchAttributeType }[] = [
  { name: 'CustomerId', type: 'keyword' },
  { name: 'OrderNotes', type: 'text' },
  { name: 'OrderTotal', type: 'double' },
  { name: 'ItemCount', type: 'integer' },
  { name: 'IsGift', type: 'boolean' },
  { name: 'ShipBy', type: 'datetime' },
  { name: 'Tags', type: 'keyword-list' },
  { name: 'LegacyScore', type: 'unknown' },
];

/** Reset point pages: Workflow Task events a reset can start after, ten History events to a page. */
export const resetPageSize = 10;

export type JournalSource = 'app' | 'receipt';
export type JournalEntry = {
  id: string;
  at: string;
  time: string;
  title: string;
  detail: string;
  /** The state the app or the receipt records. It is never "Verified": only what was seen. */
  state: string;
  tone: 'info' | 'danger' | 'warning' | 'success' | 'neutral';
  /** What a "Check what Temporal shows" read returns, as `receipt.reconcile` shapes it. */
  reconcile: 'none' | 'observed-run' | 'observed-update' | 'observed-batch' | 'missing-run-id' | 'not-found';
  receipt?: { operationId: string; acceptance: 'accepted' | 'unconfirmed'; runId?: string };
};

export const journalEntries: JournalEntry[] = [
  { id: 'j9', at: '2026-11-20T21:45:12Z', time: '9:45 PM', title: 'Update amend(9) on contract-mwocu55m', detail: 'Accepted by the workflow. This app kept the update ID, since an update has no receipt.', state: 'Not yet observed', tone: 'info', reconcile: 'observed-update' },
  { id: 'j8', at: '2026-11-20T21:44:30Z', time: '9:44 PM', title: 'Start batch terminate-stuck-approvals', detail: 'Applied from a reviewed plan, 60 runs frozen from the query. This app kept the batch job ID.', state: 'Not yet observed', tone: 'info', reconcile: 'observed-batch' },
  { id: 'j7', at: '2026-11-20T21:43:18Z', time: '9:43 PM', title: 'Start order-ord-064', detail: 'The request timed out, and the client never recorded which run accepted it. The receipt is unconfirmed.', state: 'Unconfirmed', tone: 'warning', reconcile: 'missing-run-id', receipt: { operationId: 'e1c9a4f07b2d', acceptance: 'unconfirmed' } },
  { id: 'j6', at: '2026-11-20T21:42:40Z', time: '9:42 PM', title: 'Start order-ord-063', detail: 'Accepted. The receipt records the run that accepted it.', state: 'Accepted', tone: 'success', reconcile: 'observed-run', receipt: { operationId: '7f03d5b8a6e1', acceptance: 'accepted', runId: '01a1f6d2-91ab-7c4e-8d20-5b7e13f9c0a2' } },
  { id: 'j5', at: '2026-11-20T21:42:10Z', time: '9:42 PM', title: 'Signal approve to order-ord-061', detail: 'Accepted. Waiting to see the signal in the run\'s history. Signals have no receipt, so only this app remembers it.', state: 'Not yet observed', tone: 'info', reconcile: 'none' },
  { id: 'j4', at: '2026-11-20T21:40:02Z', time: '9:40 PM', title: 'Update amend(15) on contract-mwocu55m', detail: 'Rejected by the workflow\'s validator: "amount exceeds limit". No event records this; only this app does.', state: 'Rejected', tone: 'danger', reconcile: 'not-found' },
  { id: 'j3', at: '2026-11-20T21:31:44Z', time: '9:31 PM', title: 'Terminate order-mwocumce-ord-047', detail: 'Outcome unknown: the request timed out. Check what Temporal shows before retrying; the run may already be [[Terminated]].', state: 'Unknown', tone: 'warning', reconcile: 'observed-run' },
  { id: 'j2', at: '2026-11-20T21:20:13Z', time: '9:20 PM', title: 'Reset activityShapes to workflow task 3', detail: `Completed from a reviewed reset plan. Temporal shows run …${resetRunId.slice(-6)} open, started from event #13.`, state: 'Observed', tone: 'success', reconcile: 'none' },
  { id: 'j1', at: '2026-11-20T21:02:51Z', time: '9:02 PM', title: 'Set deployment orders ramping to 2026.11.20 at 25%', detail: 'Completed. Task queue orders reports the ramp.', state: 'Observed', tone: 'success', reconcile: 'none' },
];

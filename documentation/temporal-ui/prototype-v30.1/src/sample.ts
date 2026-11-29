// Sample data for the prototype. Executions and runs are real histories captured from a Temporal
// 1.32.2 dev server; the platform records (schedules, workers, deployments, and so on) are
// illustrative and labelled as examples on every page that shows them.
import captured from './data.json';

export type SampleEvent = {
  id: number;
  type: string;
  typeCode: number;
  family: string;
  timeMs: number;
  summary: string;
  bytes: number;
  attributes: unknown;
};
export type SampleItem = { kind: string; name: string; from: number; to: number; attempt: number | null; startedAt: number | null; closedType: string | null };
export type SampleRun = {
  historyId: string;
  workflowId: string;
  runId: string;
  title: string;
  blurb: string;
  status: string;
  events: SampleEvent[];
  items: SampleItem[];
  tasks: { n: number; scheduled: number; started: number | null; ended: number | null }[];
  endMs: number;
};
export type SampleExecution = {
  historyId: string;
  workflowId: string;
  runId: string;
  workflowType: string;
  status: string;
  startedAt: string;
  durationMs: number;
  events: number;
  title: string;
  group: string;
};

/** Cinder's copy never uses a middle dot as a separator, so captured titles get a comma. */
const tidy = (text: string) => text.replace(/\s*·\s*/g, ', ');

export const executions: SampleExecution[] = (captured.executions as SampleExecution[]).map((execution) => ({ ...execution, title: tidy(execution.title) }));
export const runs: Record<string, SampleRun> = Object.fromEntries(
  Object.entries(captured.runs as Record<string, SampleRun>).map(([id, sample]) => [id, { ...sample, title: tidy(sample.title) }]),
);
export const capturedAt: string = captured.capturedAt;
export const serverVersion: string = captured.server;
export const sdkVersion: string = captured.sdk;

/** The one way a run's ID is printed on the run pages, here and in the rail. */
export const workflowTypeOf = (historyId: string) => executions.find((execution) => execution.historyId === historyId)?.workflowType;
export const shortRun = (runId: string) => `…${runId.slice(-6)}`;
export function seconds(milliseconds: number): string {
  return `${(milliseconds / 1000).toFixed(3)} s`;
}
export function duration(milliseconds: number): string {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  if (milliseconds < 60_000) return `${(milliseconds / 1000).toFixed(milliseconds < 10_000 ? 2 : 1)} s`;
  if (milliseconds < 2 * 3_600_000) return `${Math.round(milliseconds / 60_000)} min`;
  if (milliseconds < 2 * 86_400_000) return `${Math.round(milliseconds / 3_600_000)} h`;
  return `${Math.round(milliseconds / 86_400_000)} days`;
}

export const runChoices = [
  { id: 'activity-shapes', label: 'Activities, a timer, and a child' },
  { id: 'pop-ord-003', label: 'Order ord-003' },
  { id: 'cross-coordinator', label: 'Coordinator that fails' },
  { id: 'fanout', label: 'Fan-out' },
  { id: 'cross-biller', label: 'Biller, the child that fails' },
  { id: 'entity-run-03', label: 'Account, run 4 of 9' },
];

export const connections = [
  { id: 'local', name: 'Local development server', address: '127.0.0.1:7233', status: 'online' as const, statusLabel: 'Healthy', version: serverVersion, namespaces: ['default', 'orders', 'lab'] },
  { id: 'staging', name: 'Staging', address: 'temporal.staging.internal:7233', status: 'danger' as const, statusLabel: 'Unreachable for 4 min', version: '1.32.2', namespaces: [] as string[] },
];

export const namespaces = [
  { name: 'default', state: 'Registered', retention: '3 days', archival: 'Off', description: 'Created by the local server' },
  { name: 'orders', state: 'Registered', retention: '30 days', archival: 'On, to file://archive/orders', description: 'Order fulfillment' },
  { name: 'lab', state: 'Registered', retention: '1 day', archival: 'Off', description: 'History Lens Lab captures' },
  { name: 'legacy-billing', state: 'Deleting', retention: '7 days', archival: 'Off', description: 'Being removed' },
];

export const nexusEndpoints = [
  { name: 'payments', target: 'Namespace payments, task queue payments-nexus', version: '4', description: 'Charges and refunds' },
  { name: 'inventory', target: 'Namespace orders, task queue inventory-nexus', version: '2', description: 'Reservations' },
  { name: 'notifications', target: 'External URL https://notify.internal/nexus', version: '1', description: 'Email and SMS' },
];

export const clusters = [
  { name: 'active', address: '127.0.0.1:7233', connected: 'Yes', replicating: 'Yes', role: 'This cluster' },
  { name: 'standby-west', address: 'temporal-west.internal:7233', connected: 'Yes', replicating: 'No', role: 'Remote' },
];

/** The run a reset of activityShapes started, in the journal and on the Actions tab. An example. */
export const resetRunId = '01a1f6c5-2c1e-7d3a-9b4f-6e0c2da184a6';

export const journal = [
  { id: 'j5', at: '2026-11-20T21:42:10Z', time: '9:42 PM', title: 'Signal approve to order-ord-061', detail: 'Accepted. Waiting to see the signal in the run\'s history.', state: 'Verifying', tone: 'info' as const },
  { id: 'j4', at: '2026-11-20T21:40:02Z', time: '9:40 PM', title: 'Update amend(15) on contract-mwocu55m', detail: 'Rejected by the workflow\'s validator: "amount exceeds limit". No event records this; only the journal does.', state: 'Rejected', tone: 'danger' as const },
  { id: 'j3', at: '2026-11-20T21:31:44Z', time: '9:31 PM', title: 'Terminate order-mwocumce-ord-047', detail: 'Outcome unknown: the request timed out. Reconcile before retrying; the run may already be [[Terminated]].', state: 'Unknown', tone: 'warning' as const },
  { id: 'j2', at: '2026-11-20T21:20:13Z', time: '9:20 PM', title: 'Reset activityShapes to workflow task 3', detail: 'Completed and verified: new run …a184a6 started from event #13.', state: 'Verified', tone: 'success' as const },
  { id: 'j1', at: '2026-11-20T21:02:51Z', time: '9:02 PM', title: 'Set deployment orders ramping to 2026.11.20 at 25%', detail: 'Completed and verified: task queue orders reports the ramp.', state: 'Verified', tone: 'success' as const },
];

/** Times are in UTC, the zone Temporal records them in. The example clock is Nov 20, 21:42 UTC. */
export const schedules = [
  { id: 'nightly-reconcile', spec: 'Every day at 02:00 UTC', short: 'Daily at 02:00', calendar: 'hour=2 minute=0', workflowType: 'reconcile', taskQueue: 'orders', action: 'Start workflow reconcile on task queue orders', state: 'Active', lastResult: 'Failed', next: 'Nov 21, 02:00', nextTimes: ['Nov 21, 02:00', 'Nov 22, 02:00', 'Nov 23, 02:00'], overlap: 'Skip', nextText: 'Nov 21, 22 and 23 at 02:00 UTC', updated: 'Nov 3, 11:20', every: 24 * 3_600_000, openRuns: 0 },
  { id: 'hourly-digest', spec: 'Every hour at :15 UTC', short: 'Hourly at :15', calendar: 'minute=15', workflowType: 'digest', taskQueue: 'notifications', action: 'Start workflow digest on task queue notifications', state: 'Active', lastResult: 'Running', next: 'Nov 20, 22:15', nextTimes: ['Nov 20, 22:15', 'Nov 20, 23:15', 'Nov 21, 00:15'], overlap: 'Buffer one', nextText: 'Today at 22:15 and 23:15, Nov 21 at 00:15 UTC', updated: 'Oct 28, 08:02', every: 3_600_000, openRuns: 1 },
  { id: 'quarterly-audit', spec: 'First day of each quarter at 09:00 UTC', short: 'Quarterly at 09:00', calendar: 'month=1,4,7,10 dayOfMonth=1 hour=9', workflowType: 'audit', taskQueue: 'compliance', action: 'Start workflow audit on task queue compliance', state: 'Paused', lastResult: 'Completed', next: 'Paused', nextTimes: ['Jan 1, 09:00', 'Apr 1, 09:00', 'Jul 1, 09:00'], overlap: 'Skip', nextText: 'Jan 1, Apr 1 and Jul 1 at 09:00 UTC', updated: 'Nov 12, 09:14', every: 90 * 24 * 3_600_000, openRuns: 0 },
];

export const scheduleActions = [
  { id: 'a3', at: '2026-11-20T02:00:00Z', time: 'Today, 2:00 AM', title: 'Started reconcile-2026-11-20, which failed', workflowId: 'reconcile-2026-11-20', result: 'Failed', tone: 'danger' as const },
  { id: 'a2', at: '2026-11-19T02:00:00Z', time: 'Yesterday, 2:00 AM', title: 'Started reconcile-2026-11-19, which failed', workflowId: 'reconcile-2026-11-19', result: 'Failed', tone: 'danger' as const },
  { id: 'a1', at: '2026-11-18T02:00:00Z', time: 'Nov 18, 2:00 AM', title: 'Started reconcile-2026-11-18, which completed', workflowId: 'reconcile-2026-11-18', result: 'Completed', tone: 'success' as const },
];

/** Each schedule's own recent actions, newest first. The nightly schedule's are `scheduleActions`. */
export const scheduleRuns: Record<string, { id: string; at: string; workflowId: string; result: string }[]> = {
  'nightly-reconcile': scheduleActions.map((item) => ({ id: item.id, at: item.at, workflowId: item.workflowId, result: item.result })),
  'hourly-digest': [
    { id: 'h3', at: '2026-11-20T21:15:00Z', workflowId: 'digest-2026-11-20-21', result: 'Running' },
    { id: 'h2', at: '2026-11-20T20:15:00Z', workflowId: 'digest-2026-11-20-20', result: 'Completed' },
    { id: 'h1', at: '2026-11-20T19:15:00Z', workflowId: 'digest-2026-11-20-19', result: 'Completed' },
  ],
  'quarterly-audit': [{ id: 'q1', at: '2026-10-01T09:00:00Z', workflowId: 'audit-2026-q4', result: 'Completed' }],
};

export const workers = [
  { key: 'worker@lab-1', identity: 'worker@lab', taskQueues: 'lab, orders', status: 'Running', statusTone: 'online' as const, heartbeat: '4 s ago', build: '2026.11.20' },
  { key: 'worker@lab-2', identity: 'worker@lab', taskQueues: 'orders', status: 'Running', statusTone: 'online' as const, heartbeat: '6 s ago', build: '2026.11.13' },
  { key: 'billing-7', identity: 'billing@host-7', taskQueues: 'billing', status: 'Heartbeat stopped', statusTone: 'danger' as const, heartbeat: '3 min ago', build: '2026.11.13' },
];

export const pollers = [
  { identity: 'worker@lab', lastAccess: '1 s ago', ratePerSecond: '100,000', build: '2026.11.20' },
  { identity: 'worker@lab', lastAccess: '2 s ago', ratePerSecond: '100,000', build: '2026.11.13' },
];

export const deploymentVersions = [
  { build: '2026.11.20', status: 'Ramping', share: '25%', drainage: 'Not applicable', created: 'Today' },
  { build: '2026.11.13', status: 'Current', share: '75%', drainage: 'Not applicable', created: 'Nov 13' },
  { build: '2026.11.06', status: 'Draining', share: '0%', drainage: '14 runs still pinned', created: 'Nov 6' },
  { build: '2026.10.30', status: 'Drained', share: '0%', drainage: 'Drained Nov 15', created: 'Oct 30' },
];

/** What Visibility counts for the runs pinned to each build: running now, and failed. An example, read with a count query. */
export const versionWatch: Record<string, { running: number; failed: number }> = {
  '2026.11.20': { running: 38, failed: 2 },
  '2026.11.13': { running: 212, failed: 5 },
  '2026.11.06': { running: 14, failed: 0 },
  '2026.10.30': { running: 0, failed: 0 },
};

/** The deployments the example names. Only orders has more than one version. */
export const deploymentNames = ['orders', 'billing'];
export const billingVersions = [{ build: '2026.11.13', status: 'Current', share: '100%', drainage: 'Not applicable', created: 'Nov 13' }];

export const batches = [
  { id: 'terminate-stuck-approvals', operation: 'Terminate', query: "WorkflowType = 'order' AND ExecutionStatus = 'Running' AND StartTime < '2026-11-19'", mode: 'Frozen at start', total: 60, completed: 40, failed: 1, state: 'Running', startedAt: 'Nov 20, 21:36', closedAt: '', startedBy: 'oncall@host-3', reason: 'Approvals stuck behind the card-processor outage' },
  { id: 'signal-reprice', operation: 'Signal reprice', query: "WorkflowType = 'subscription'", mode: 'Evaluated live', total: 1204, completed: 1204, failed: 0, state: 'Completed', startedAt: 'Nov 20, 14:05', closedAt: 'Nov 20, 14:19', startedBy: 'pricing@host-1', reason: 'Quarterly price change' },
];

export const searchAttributes = [
  { name: 'CustomerId', type: 'Keyword', scope: 'This namespace' },
  { name: 'OrderTotal', type: 'Double', scope: 'This namespace' },
  { name: 'Region', type: 'Keyword', scope: 'This namespace' },
  { name: 'TemporalChangeVersion', type: 'KeywordList', scope: 'System' },
  { name: 'BuildIds', type: 'KeywordList', scope: 'System' },
];

export const workflowRules = [
  { id: 'pause-on-card-declined', activityType: 'chargeCard', failureType: 'CardDeclined', action: 'Pause the activity', expires: 'Nov 26, 12:00 UTC' },
];

export const orderQueue = [
  { id: 'ord-061', customer: 'Dana Whitfield', amount: '$456.00', waiting: '42 min', reason: 'Total above the $400 auto-approve limit', items: '3 items: 2 standing desks, 1 monitor arm', shipTo: 'Portland, OR' },
  { id: 'ord-062', customer: 'Priya Nair', amount: '$1,280.00', waiting: '18 min', reason: 'New customer, first order', items: '1 item: studio monitor pair', shipTo: 'Austin, TX' },
  { id: 'ord-063', customer: 'Sam Okafor', amount: '$412.50', waiting: '3 min', reason: 'Total above the $400 auto-approve limit', items: '2 items: 2 office chairs', shipTo: 'Chicago, IL' },
];

/** Closed order runs, from `workflow.search`: close time, and the outcome the order workflow reports. Search does not say who decided. */
export const closedOrders = [
  { id: 'ord-058', customer: 'Lee Ng', amount: '$512.00', outcome: 'Rejected', at: 'Nov 20, 20:58', by: '' },
  { id: 'ord-057', customer: 'Ana Costa', amount: '$433.10', outcome: 'Approved', at: 'Nov 20, 20:31', by: '' },
];

/** How far into a captured run an open run has got: the point every run tab reads it at while the run is open. */
export const openAtMs = (run: { endMs: number }) => Math.min(run.endMs * 0.67, run.endMs - 1);

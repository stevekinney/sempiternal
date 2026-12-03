// Sample data for the operator features: connection.status, connection.capabilities, saved-view
// bundles and enrichment, and write receipts for Updates and batches. Every value is an example.
import { executions } from './sample';
import { profiles, type DoctorReport } from './sample-observations';
import type { JournalEntry } from './sample-plans';

// ---------------------------------------------------------------------------------------------
// connection.capabilities
//
// One entry per proposed call. The host decides in this order: is the operation installed, is the
// caller allowed this exact call, does runtime evidence support it, and does policy require a plan.
// An entry that stops early carries nothing from the later steps.

export type RuntimeCapability = { state: 'supported'; maturity: 'stable' | 'preview' } | { state: 'unknown' | 'disabled' | 'unsupported' | 'forbidden'; reason: string };
export type CapabilityEntry = {
  operation: string;
  installation: 'installed' | 'host-configuration-required' | 'unknown-operation';
  authorization: 'allowed' | 'forbidden' | 'unauthenticated' | 'invalid-input' | 'unknown' | 'not-applicable';
  capability?: RuntimeCapability;
  serverSupport?: { state: 'advertised' | 'not-advertised'; source: 'temporal-system-info'; serverVersion: string };
  dispatch?: 'direct' | 'review-plan-required';
};

export type CapabilityKind =
  | 'available'
  | 'preview'
  | 'plan-required'
  | 'not-installed'
  | 'host-configuration'
  | 'unauthenticated'
  | 'forbidden'
  | 'authorization-unknown'
  | 'invalid-input'
  | 'unknown'
  | 'unsupported'
  | 'disabled'
  | 'runtime-forbidden';

/** Turns the contract's evidence into one reason, in the order the host decides. */
export function capabilityKind(entry: CapabilityEntry): CapabilityKind {
  if (entry.installation === 'unknown-operation') return 'not-installed';
  if (entry.installation === 'host-configuration-required') return 'host-configuration';
  if (entry.authorization === 'unauthenticated') return 'unauthenticated';
  if (entry.authorization === 'forbidden') return 'forbidden';
  if (entry.authorization === 'invalid-input') return 'invalid-input';
  if (entry.authorization !== 'allowed') return 'authorization-unknown';
  const { capability } = entry;
  if (capability?.state === 'unknown') return 'unknown';
  if (capability?.state === 'unsupported') return 'unsupported';
  if (capability?.state === 'disabled') return 'disabled';
  if (capability?.state === 'forbidden') return 'runtime-forbidden';
  if (entry.dispatch === 'review-plan-required') return 'plan-required';
  return capability?.state === 'supported' && capability.maturity === 'preview' ? 'preview' : 'available';
}

export const advertisedVersion = '1.32.2';
/** The two families whose evidence includes what Temporal itself advertises. */
export const advertisedFamilies = ['schedule', 'task-queue-versioning'];

/** What an entry for this operation looks like when the host reports this kind of result. */
export function entryFor(kind: CapabilityKind, operation: string): CapabilityEntry {
  const family = operation.split('.')[0];
  const serverSupport = advertisedFamilies.includes(family) ? { state: 'advertised' as const, source: 'temporal-system-info' as const, serverVersion: advertisedVersion } : undefined;
  const installed = { operation, installation: 'installed' as const };
  const allowed = { ...installed, authorization: 'allowed' as const };
  switch (kind) {
    case 'not-installed':
      return { operation, installation: 'unknown-operation', authorization: 'not-applicable' };
    case 'host-configuration':
      return { operation, installation: 'host-configuration-required', authorization: 'not-applicable' };
    case 'unauthenticated':
      return { ...installed, authorization: 'unauthenticated' };
    case 'forbidden':
      return { ...installed, authorization: 'forbidden' };
    case 'authorization-unknown':
      return { ...installed, authorization: 'unknown' };
    case 'invalid-input':
      return { ...installed, authorization: 'invalid-input' };
    case 'unknown':
      return { ...allowed, capability: { state: 'unknown', reason: 'The host has no capability evidence for this action' }, dispatch: 'direct', serverSupport };
    case 'unsupported':
      return { ...allowed, capability: { state: 'unsupported', reason: 'The connected server does not support this action' }, dispatch: 'direct', serverSupport };
    case 'disabled':
      return { ...allowed, capability: { state: 'disabled', reason: 'This action is turned off for the connection' }, dispatch: 'direct', serverSupport };
    case 'runtime-forbidden':
      return { ...allowed, capability: { state: 'forbidden', reason: 'The runtime refuses this caller for this action' }, dispatch: 'direct', serverSupport };
    case 'plan-required':
      return { ...allowed, capability: { state: 'supported', maturity: 'stable' }, dispatch: 'review-plan-required', serverSupport };
    case 'preview':
      return { ...allowed, capability: { state: 'supported', maturity: 'preview' }, dispatch: 'direct', serverSupport };
    default:
      return { ...allowed, capability: { state: 'supported', maturity: 'stable' }, dispatch: 'direct', serverSupport };
  }
}

export type CapabilityCopy = { label: string; title: string; body: string; tone: 'neutral' | 'warning' | 'info'; blocks: boolean };
export const capabilityCopy: Record<CapabilityKind, CapabilityCopy> = {
  available: { label: 'Available', title: 'This host reports it as available', body: 'The operation is installed, the host allows this exact call, and its runtime evidence says it is supported. That is evidence from the host, not a promise that the call will succeed.', tone: 'neutral', blocks: false },
  preview: { label: 'Available, preview', title: 'This host reports it as a preview', body: 'The operation is installed and allowed, and the runtime evidence calls it a preview, so its behavior can still change.', tone: 'neutral', blocks: false },
  'plan-required': { label: 'Plan required', title: 'This host sends it only from a reviewed plan', body: 'You are allowed to do this, but the host refuses a direct call and runs it only from a plan that someone prepared and reviewed. A direct call is refused as forbidden, with nothing sent to Temporal.', tone: 'info', blocks: true },
  'not-installed': { label: 'Not installed', title: 'This host does not install this operation', body: 'The host has no operation by this name, so a call would be refused before it left. Nothing in this app, and nothing you can change, adds it. A different or newer host might.', tone: 'neutral', blocks: true },
  'host-configuration': { label: 'Host configuration required', title: 'This host has not been set up for this', body: 'The operation exists, but it works only when whoever runs this host configures it. Until then it is not installed, and the host cannot say anything about your access to it.', tone: 'neutral', blocks: true },
  unauthenticated: { label: 'Not signed in', title: 'The host does not know who is asking', body: 'The host cannot decide whether you may do this without knowing who you are. Sign in to the connection, then check again.', tone: 'warning', blocks: true },
  forbidden: { label: 'Not authorized', title: 'You are not allowed to do this here', body: 'The host checked this exact call against your access and refused it. The refusal is about you and this call, not about the server. Ask whoever manages access to this connection.', tone: 'warning', blocks: true },
  'authorization-unknown': { label: 'Access not known', title: 'The host cannot say whether you may do this', body: 'This operation has no access check the host can run ahead of time. The call is neither promised nor refused until you send it, and a refusal then would be final for that call.', tone: 'neutral', blocks: false },
  'invalid-input': { label: 'Cannot be checked', title: 'This page proposed a call the host cannot check', body: 'The input this action would send does not match the operation’s schema, so no access or capability check ran. That points to a defect in this page, not to anything about your access or the server.', tone: 'warning', blocks: true },
  unknown: { label: 'No runtime evidence', title: 'The host has no evidence either way', body: 'The operation is installed and you are allowed to try it, but the host has no runtime evidence about whether the connected server supports it. It may work and it may be refused. This is not a refusal.', tone: 'neutral', blocks: false },
  unsupported: { label: 'Unsupported', title: 'The runtime says this is not supported', body: 'The host’s runtime evidence says the connected server does not support this action. A call would be refused, so it is not offered.', tone: 'neutral', blocks: true },
  disabled: { label: 'Disabled', title: 'Turned off for this connection', body: 'Whoever runs the host or the server decides whether it is enabled. This page cannot change it.', tone: 'neutral', blocks: true },
  'runtime-forbidden': { label: 'Refused by the runtime', title: 'The runtime refuses this caller', body: 'The host allowed the call, but its runtime evidence says this caller is forbidden for the action. Ask whoever manages access to this connection which of the two rules is meant to apply.', tone: 'warning', blocks: true },
};

/** What the person running the host does to enable an operation, where the toolkit says so. */
export function hostEnables(operation: string): string {
  if (operation.startsWith('view.')) return 'Start the CLI and the STDIO MCP server with --views-directory PATH.';
  if (operation.startsWith('receipt.') || operation === 'workflow.update' || operation.startsWith('batch.')) return 'Start the CLI and the STDIO MCP server with --receipt-directory PATH.';
  return 'Whoever runs the host sets it in the host’s operator configuration.';
}

/** Every kind a page can show, for each page's example control. */
export const capabilityExampleOptions: { value: string; label: string }[] = [
  { value: 'available', label: 'Available' },
  { value: 'plan-required', label: 'Plan required' },
  { value: 'not-installed', label: 'Not installed' },
  { value: 'host-configuration', label: 'Host configuration required' },
  { value: 'unauthenticated', label: 'Not signed in' },
  { value: 'forbidden', label: 'Caller not authorized' },
  { value: 'runtime-forbidden', label: 'Runtime refuses the caller' },
  { value: 'authorization-unknown', label: 'Access not known' },
  { value: 'unknown', label: 'No runtime evidence' },
  { value: 'unsupported', label: 'Runtime says unsupported' },
  { value: 'disabled', label: 'Runtime says disabled' },
  { value: 'invalid-input', label: 'Proposed call cannot be checked' },
];

/** The kind a page starts with, from the `capability` link parameter. */
export function capabilityFromLink(value: string | undefined, fallback: CapabilityKind = 'available'): CapabilityKind {
  return value && value in capabilityCopy ? (value as CapabilityKind) : fallback;
}

export type CapabilityCheck = { id: string; label: string; operation: string; page: string; pageLabel: string; entry: CapabilityEntry };
/** The proposed calls the Connections page checks in one request. Twenty is the most a request may carry. */
const proposed: { label: string; operation: string; page: string; pageLabel: string }[] = [
  { label: 'Reset a run', operation: 'workflow.reset', page: 'run-actions', pageLabel: 'Actions' },
  { label: 'Pause a run', operation: 'workflow.pause', page: 'run-actions', pageLabel: 'Actions' },
  { label: 'Change a run’s worker version', operation: 'workflow.change-version', page: 'run-actions', pageLabel: 'Actions' },
  { label: 'Terminate a run', operation: 'workflow.terminate', page: 'run-actions', pageLabel: 'Actions' },
  { label: 'Start a batch', operation: 'batch.start', page: 'batches', pageLabel: 'Batches' },
  { label: 'Stop a batch', operation: 'batch.stop', page: 'batches', pageLabel: 'Batches' },
  { label: 'Trigger or pause a schedule', operation: 'schedule.patch', page: 'schedules', pageLabel: 'Schedules' },
  { label: 'Delete a schedule', operation: 'schedule.delete', page: 'schedules', pageLabel: 'Schedules' },
  { label: 'Register a namespace', operation: 'namespace.register', page: 'namespaces', pageLabel: 'Namespaces' },
  { label: 'Delete a namespace', operation: 'namespace.delete', page: 'namespaces', pageLabel: 'Namespaces' },
  { label: 'Remove a Search Attribute', operation: 'namespace.remove-search-attributes', page: 'namespace-settings', pageLabel: 'Settings' },
  { label: 'Delete a workflow rule', operation: 'workflow-rule.delete', page: 'namespace-settings', pageLabel: 'Settings' },
  { label: 'Set a deployment’s ramp', operation: 'deployment.set-ramping', page: 'deployments', pageLabel: 'Deployments' },
  { label: 'Delete a deployment', operation: 'deployment.delete', page: 'deployments', pageLabel: 'Deployments' },
  { label: 'Export saved views', operation: 'view.export', page: 'executions', pageLabel: 'Executions' },
  { label: 'Inspect a write receipt', operation: 'receipt.inspect-write', page: 'command-journal', pageLabel: 'Command journal' },
];

export type CapabilityHost = 'typical' | 'restricted' | 'plan-only';
export const capabilityHosts: { value: CapabilityHost; label: string }[] = [
  { value: 'typical', label: 'A typical host' },
  { value: 'restricted', label: 'A restricted host' },
  { value: 'plan-only', label: 'A plan-only host' },
];
// What each operation reports on the restricted example host, so every kind appears once.
const restricted: Record<string, CapabilityKind> = {
  'workflow.reset': 'available',
  'workflow.pause': 'disabled',
  'workflow.change-version': 'unknown',
  'workflow.terminate': 'forbidden',
  'batch.start': 'plan-required',
  'batch.stop': 'authorization-unknown',
  'schedule.patch': 'unsupported',
  'schedule.delete': 'runtime-forbidden',
  'namespace.register': 'unauthenticated',
  'namespace.delete': 'forbidden',
  'namespace.remove-search-attributes': 'not-installed',
  'workflow-rule.delete': 'invalid-input',
  'deployment.set-ramping': 'preview',
  'deployment.delete': 'forbidden',
  'view.export': 'host-configuration',
  'receipt.inspect-write': 'host-configuration',
};

export function capabilityReport(host: CapabilityHost, options: { views: boolean; receipts: boolean }): { observedAt: number; checks: CapabilityCheck[] } {
  const checks = proposed.map((item) => {
    let kind: CapabilityKind = 'available';
    if (host === 'restricted') kind = restricted[item.operation] ?? 'available';
    else {
      if (item.operation === 'workflow.pause') kind = 'disabled';
      if (item.operation === 'view.export' && !options.views) kind = 'host-configuration';
      if (item.operation === 'receipt.inspect-write' && !options.receipts) kind = 'host-configuration';
      if (host === 'plan-only' && /^(workflow\.(reset|terminate|change-version)|batch\.|schedule\.|namespace\.|workflow-rule\.|deployment\.)/.test(item.operation) && kind === 'available') kind = 'plan-required';
    }
    return { id: item.operation, ...item, entry: entryFor(kind, item.operation) };
  });
  return { observedAt: Date.parse('2026-11-20T21:45:03Z'), checks };
}

// ---------------------------------------------------------------------------------------------
// connection.status

export type Observation<Data> =
  | { state: 'observed'; observedAt: number; data: Data }
  | { state: 'unavailable'; observedAt: number; code: string }
  | { state: 'host-configuration-required'; observedAt: number };

export type QueueStatus = { summary: string; backlog: string; age: string; pollers: number; findings: string[] };
export type RunStatus = { status: string; workflowType: string; startTime: string; closeTime: string | null };
export type ProjectStatusSample = {
  namespace: string;
  startedAt: number;
  completedAt: number;
  connection: Observation<DoctorReport>;
  queues: { queue: string; observation: Observation<QueueStatus> }[];
  executions: { historyId: string; workflowId: string; runId: string; observation: Observation<RunStatus> }[];
};

export type StatusScenario = 'partial' | 'answered' | 'no-doctor' | 'doctor-failed' | 'all-failed';
export const statusScenarios: { value: StatusScenario; label: string }[] = [
  { value: 'partial', label: 'Some children fail' },
  { value: 'answered', label: 'Every child answers' },
  { value: 'no-doctor', label: 'The host has no doctor handler' },
  { value: 'doctor-failed', label: 'Doctor runs and a check fails' },
  { value: 'all-failed', label: 'Every child fails' },
];

export const maxStatusQueues = 4;
export const maxStatusRuns = 8;
export const statusQueues = ['orders', 'billing', 'lab', 'notifications', 'compliance'];
const queueSamples: Record<string, QueueStatus> = {
  orders: { summary: 'Two pollers are asking for work and the backlog of 12 tasks is draining.', backlog: '12', age: '3 s', pollers: 2, findings: [] },
  billing: { summary: 'No poller has asked for work recently, and 1,240 tasks are waiting.', backlog: '1,240', age: '14 min', pollers: 0, findings: ['No recent pollers'] },
  lab: { summary: 'Two pollers, nothing waiting.', backlog: '0', age: 'None', pollers: 2, findings: [] },
  notifications: { summary: 'One poller, three tasks waiting for a few seconds.', backlog: '3', age: '6 s', pollers: 1, findings: [] },
  compliance: { summary: 'One poller, nothing waiting.', backlog: '0', age: 'None', pollers: 1, findings: [] },
};

/** The captured runs a person can pick from, one per Workflow ID. */
export const statusRunChoices = (() => {
  const seen = new Set<string>();
  return executions.filter((item) => (seen.has(item.workflowId) ? false : (seen.add(item.workflowId), true))).slice(0, 12);
})();

const failureCodes = { queue: 'DEADLINE_EXCEEDED', denied: 'FORBIDDEN', missing: 'NOT_FOUND', down: 'UNAVAILABLE' };

/** One snapshot. A later `snapshot` number is a later sample, so its times move forward. */
export function takeSnapshot(options: { scenario: StatusScenario; queues: string[]; runs: string[]; snapshot: number }): ProjectStatusSample {
  const { scenario, queues, runs, snapshot } = options;
  const startedAt = Date.parse('2026-11-20T21:45:03.100Z') + snapshot * 7_000;
  let clock = startedAt;
  const tick = (step: number) => (clock += step);
  const all = scenario === 'all-failed';
  const connection: Observation<DoctorReport> =
    scenario === 'no-doctor'
      ? { state: 'host-configuration-required', observedAt: tick(12) }
      : all
        ? { state: 'unavailable', observedAt: tick(900), code: failureCodes.queue }
        : { state: 'observed', observedAt: tick(41), data: scenario === 'doctor-failed' ? profiles[1].doctor : profiles[0].doctor };
  const observedQueues = queues.map((queue, index) => {
    const fails = all || (scenario === 'partial' && index === 2);
    const observedAt = tick(87 + index * 11);
    return { queue, observation: fails ? ({ state: 'unavailable', observedAt, code: all ? failureCodes.down : failureCodes.queue } as const) : ({ state: 'observed', observedAt, data: queueSamples[queue] ?? queueSamples.lab } as const) };
  });
  const observedRuns = runs.map((historyId, index) => {
    const item = statusRunChoices.find((choice) => choice.historyId === historyId) ?? statusRunChoices[0];
    const observedAt = tick(64 + index * 9);
    const code = all ? failureCodes.down : scenario === 'partial' && index === 1 ? failureCodes.denied : scenario === 'partial' && index === 3 ? failureCodes.missing : undefined;
    const closed = item.status !== 'Running';
    const observation: Observation<RunStatus> = code
      ? { state: 'unavailable', observedAt, code }
      : { state: 'observed', observedAt, data: { status: item.status, workflowType: item.workflowType, startTime: item.startedAt, closeTime: closed ? new Date(Date.parse(item.startedAt) + item.durationMs).toISOString() : null } };
    return { historyId: item.historyId, workflowId: item.workflowId, runId: item.runId, observation };
  });
  return { namespace: 'default', startedAt, completedAt: tick(18), connection, queues: observedQueues, executions: observedRuns };
}

/** A clock time the way a person reads it: the viewer's local zone, 12 hours, no zone suffix. */
export const localTime = (milliseconds: number, withSeconds = true) => {
  const date = new Date(milliseconds);
  const hours = date.getHours() % 12 || 12;
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  const seconds = withSeconds ? `:${pad(date.getSeconds())}` : '';
  return `${hours}:${pad(date.getMinutes())}${seconds} ${date.getHours() < 12 ? 'AM' : 'PM'}`;
};

export const statusCodeText: Record<string, string> = {
  FORBIDDEN: 'This connection is not allowed to read it',
  NOT_FOUND: 'The server does not know this run',
  UNAVAILABLE: 'The server did not answer',
  DEADLINE_EXCEEDED: 'The read ran out of time',
  UNAUTHENTICATED: 'The host does not know who is asking',
};

// ---------------------------------------------------------------------------------------------
// view.export, view.import and view.run enrichment

export const maximumPortableViews = 100;
export const maximumBundleBytes = 512 * 1024;
export type BundleView = { name: string; query: string; sinceSeconds?: number };
export type ViewBundle = { version: 1; mode: 'saved-views'; project: string; sourceNamespace: string; views: BundleView[]; sha256: string };

/** A stand-in for the real SHA-256, so the example can show a checksum that a changed bundle fails. */
function checksum(text: string): string {
  let out = '';
  for (let lane = 0; lane < 8; lane++) {
    let hash = 0x811c9dc5 ^ (lane * 0x9e3779b1);
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    out += (hash >>> 0).toString(16).padStart(8, '0');
  }
  return out;
}
const bodyOf = (bundle: Omit<ViewBundle, 'sha256'>) => JSON.stringify({ version: bundle.version, mode: bundle.mode, project: bundle.project, sourceNamespace: bundle.sourceNamespace, views: bundle.views });
export const bundleBytes = (bundle: Omit<ViewBundle, 'sha256'>) => new TextEncoder().encode(bodyOf(bundle)).byteLength;

export function sealBundle(project: string, sourceNamespace: string, views: BundleView[]): ViewBundle {
  const body = { version: 1 as const, mode: 'saved-views' as const, project, sourceNamespace, views };
  return { ...body, sha256: checksum(bodyOf(body)) };
}
export const bundleText = (bundle: ViewBundle) => JSON.stringify(bundle, null, 2);
export const invalidBundleMessage = 'The saved-view bundle is invalid or its checksum does not match.';

/** What `view.import` does before it copies anything: one rejection for every kind of invalid bundle. */
export function verifyBundleText(text: string): { ok: true; bundle: ViewBundle } | { ok: false } {
  try {
    const value = JSON.parse(text) as ViewBundle;
    const names = value.views.map((view) => view.name);
    const valid =
      value.version === 1 && value.mode === 'saved-views' && typeof value.project === 'string' && typeof value.sourceNamespace === 'string' && /^[0-9a-f]{64}$/.test(value.sha256) &&
      value.views.length >= 1 && value.views.length <= maximumPortableViews && new Set(names).size === names.length && names.every((name) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) &&
      bundleBytes(value) <= maximumBundleBytes;
    if (!valid) return { ok: false };
    return value.sha256 === checksum(bodyOf(value)) ? { ok: true, bundle: value } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Views already in each destination namespace, besides the built-in ones. */
export const destinationViews: Record<string, string[]> = { default: [], orders: ['failed-orders', 'nightly-audit'], lab: [] };
export const builtInViewNames = ['recent-failures', 'task-issues'];
/** Import copies a view only when the destination has no view by that name. It never replaces one. */
export function importBundle(bundle: ViewBundle, existing: string[]): { imported: string[]; skipped: string[] } {
  const taken = new Set([...builtInViewNames, ...existing]);
  const imported: string[] = [];
  const skipped: string[] = [];
  for (const view of bundle.views) (taken.has(view.name) ? skipped : imported).push(view.name);
  return { imported, skipped };
}

export const enrichmentMaximum = 20;
export type Enriched = { state: 'observed'; detail: string } | { state: 'unavailable'; code: string } | { state: 'not-requested' };
/** Enrichment covers the first `maximum` rows of each page a view returns, and describes each row on its own. */
export function enrichRow(index: number, row: { status: string; durationMs: number }, pageSize = 25, maximum = enrichmentMaximum): Enriched {
  const within = index % pageSize;
  if (within >= maximum) return { state: 'not-requested' };
  if (within % 7 === 3) return { state: 'unavailable', code: 'FORBIDDEN' };
  if (within % 9 === 5) return { state: 'unavailable', code: 'NOT_FOUND' };
  return { state: 'observed', detail: row.status === 'Running' ? 'Open, no close time yet' : `Closed after ${row.durationMs < 1000 ? `${Math.round(row.durationMs)} ms` : `${(row.durationMs / 1000).toFixed(1)} s`}` };
}
export const enrichmentCodeLabel: Record<string, string> = { FORBIDDEN: 'Not authorized', NOT_FOUND: 'Not found', UNAVAILABLE: 'Unavailable', DEADLINE_EXCEEDED: 'Timed out' };

// ---------------------------------------------------------------------------------------------
// receipt.inspect-write and receipt.reconcile for Updates and batches

export type WriteReceiptState = 'prepared' | 'accepted' | 'not-found';
export type WriteReceipt = { operation: 'workflow.update' | 'batch.start' | 'batch.stop'; state: WriteReceiptState; observedAt?: string; identity: { term: string; definition: string }[] };

export const writeReceiptCopy: Record<WriteReceiptState, { label: string; body: string }> = {
  prepared: { label: 'Prepared', body: 'The host wrote this receipt before it sent the write. It does not show that Temporal received it.' },
  accepted: { label: 'Accepted', body: 'Temporal acknowledged the write and the host recorded that. This is the host’s own record, not Temporal’s.' },
  'not-found': { label: 'No receipt', body: 'The host holds no receipt for this write. A rejected write, or one refused before it was sent, leaves none, so this does not say the request never left.' },
};
export const digestNote = 'The host keeps an input digest with the receipt and compares it on a repeat. Inspecting a receipt does not return it.';

/** The journal rows that now have receipts, and what each receipt records. */
export const journalWrites: Record<string, WriteReceipt> = {
  j9: {
    operation: 'workflow.update',
    state: 'accepted',
    observedAt: '9:45 PM',
    identity: [
      { term: 'Exact Run', definition: 'default / contract-mwocu55m / run …a4c1d7' },
      { term: 'Update ID', definition: 'amend-9' },
    ],
  },
  j8: {
    operation: 'batch.start',
    state: 'accepted',
    observedAt: '9:44 PM',
    identity: [
      { term: 'Namespace', definition: 'default' },
      { term: 'Job ID', definition: 'terminate-stuck-approvals' },
    ],
  },
  j10: {
    operation: 'batch.stop',
    state: 'prepared',
    observedAt: '9:45 PM',
    identity: [
      { term: 'Namespace', definition: 'default' },
      { term: 'Job ID', definition: 'signal-reprice' },
    ],
  },
  j4: {
    operation: 'workflow.update',
    state: 'not-found',
    identity: [
      { term: 'Exact Run', definition: 'default / contract-mwocu55m / run …a4c1d7' },
      { term: 'Update ID', definition: 'amend-15' },
    ],
  },
};

/** The sample plans file still says an update has no receipt and a batch is kept only by this app. */
export const journalDetails: Record<string, string> = {
  j9: 'Accepted by the workflow. The host kept a receipt for this exact-Run Update before it sent it, and updated the receipt once Temporal accepted it.',
  j8: 'Applied from a reviewed plan, 60 runs frozen from the query. The host kept a receipt for this batch start before it sent it, and updated it once Temporal accepted it.',
  j4: 'Rejected by the workflow’s validator: "amount exceeds limit". A rejected write leaves no receipt and no event; only this app records it.',
};

export const extraJournalEntries: JournalEntry[] = [
  { id: 'j10', at: '2026-11-20T21:45:50Z', time: '9:45 PM', title: 'Stop batch signal-reprice', detail: 'Outcome unknown: the request timed out after the host journaled it. The receipt is prepared and was never marked accepted. Reconcile before sending it again.', state: 'Unknown', tone: 'warning', reconcile: 'observed-batch' },
];

/** What the reconcile read shows for the rows this file adds. */
export const reconcileOverrides: Record<string, { title: string; body: string }> = {
  j10: { title: 'Temporal shows the batch completed', body: 'Batch signal-reprice is completed: 1,204 of 1,204 handled. It had already finished before the stop was journaled, so the stop may have had nothing to do.' },
};

// ---------------------------------------------------------------------------------------------
// Repeated writes: the host already holds evidence for the same identity.

export type RepeatExample = 'none-found' | 'accepted' | 'prepared' | 'conflict' | 'not-configured';
export const repeatExamples: { value: RepeatExample; label: string }[] = [
  { value: 'none-found', label: 'No receipt yet, so it sends' },
  { value: 'accepted', label: 'A receipt exists, marked accepted' },
  { value: 'prepared', label: 'A receipt exists, prepared only' },
  { value: 'conflict', label: 'A receipt exists for different input' },
  { value: 'not-configured', label: 'The host keeps no receipts' },
];
export const repeatFromLink = (value: string | undefined): RepeatExample => (repeatExamples.some((item) => item.value === value) ? (value as RepeatExample) : 'none-found');

/** The two refusals a repeated write can get. Both leave the original in Temporal alone. */
export const repeatErrors = {
  reconcile: { code: 'UNKNOWN_OUTCOME', title: 'A receipt for this write already exists', body: 'The host refuses to send it again until you reconcile. Outcome: unknown. Retry: reconcile first.' },
  conflict: { code: 'CONFLICT', title: 'This write identity is already bound to different input', body: 'The host kept a receipt for the same identity with a different input digest, so sending this would not be a repeat. Outcome: not dispatched. Retry: do not retry.' },
};

/** Who owns a receipt store: one principal, so another caller sees nothing of it. */
export const receiptStoreNote = 'A receipt store belongs to one principal on one connection. Another caller’s writes are not journaled by it, and inspecting it is refused as forbidden.';

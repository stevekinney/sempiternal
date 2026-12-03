// Example data for the capacity pages: `task-queue.diagnose`, `task-queue.telemetry` and
// `worker-fleet.prepare` / `worker-fleet.apply`. Every value is an example. The shapes follow the
// toolkit's contracts: each observation is reported, unreported, or unavailable with an error
// code, and the three are never collapsed into a zero.

export type Observation<Data> = { state: 'reported'; data: Data } | { state: 'unreported' } | { state: 'unavailable'; code: string };
export type Target = { type: 'unversioned' } | { type: 'legacy-version'; version: string } | { type: 'version'; deployment: string; buildId: string };
export type Section = 'statistics' | 'pollers' | 'configuration' | 'routing' | 'versions' | 'telemetry' | 'workers';
export type TaskType = 'workflow' | 'activity' | 'nexus';
export type Selection = 'both' | TaskType;

export type Sample = {
  observedAt: number;
  statistics: Observation<{ backlog: string; age?: string; added: number; dispatched: number; rateLimitingActive: boolean }>;
  pollers: Observation<{ count: number; versionKnown: number }>;
  configuration: Observation<{ configured?: number; effective?: number; source?: 'api' | 'worker' | 'system' | 'unknown' }>;
  routing: Observation<{ current: Target; ramp: { type: 'inactive' } | { type: 'active'; target: Target; percentage: number } }>;
  versions: Observation<{ target: Target; count: number; unknown: number }[]>;
};
export type Finding = { code: FindingCode; summary: string; evidence: { sample: number; section: Section }[]; nextCheck?: string };
export type FindingCode =
  | 'no-recent-pollers' | 'backlog-growing' | 'backlog-aging' | 'rate-limit-configured' | 'rate-limit-active' | 'routed-build-no-pollers'
  | 'insufficient-evidence' | 'slots-exhausted' | 'resource-limit-reached' | 'downstream-latency-limit-exceeded';

export type Metrics = {
  source: string;
  observedAt: number;
  scheduleToStartP95Ms?: number;
  availableSlots?: number;
  usedSlots?: number;
  cpuUtilization?: number;
  memoryUtilization?: number;
  activityExecutionP95Ms?: number;
  downstreamLatencyP95Ms?: number;
  limits?: { cpuUtilization?: number; memoryUtilization?: number; downstreamLatencyP95Ms?: number };
};
export type WorkerEntry = {
  workerInstanceKey: string;
  status: string;
  heartbeatTime?: number;
  slotsAvailable?: number;
  slotsUsed?: number;
  cpuUtilization?: number;
  memoryUtilization?: number;
  detailUnavailable?: string;
};
export type Row = {
  taskType: TaskType;
  samples: Sample[];
  findings: Finding[];
  /** Absent when no adapter is installed or this task type was not readable. */
  telemetry?: Observation<Metrics>;
  /** Absent when the Worker Registry was not read for this row. */
  workers?: Observation<{ hasMore: boolean; entries: WorkerEntry[] }>;
};
export type FollowUp =
  | { operation: 'task-queue.section'; taskType: TaskType; section: Section }
  | { operation: 'worker.describe'; workerInstanceKey: string }
  | { operation: 'deployment.describe-version'; deployment: string; buildId: string };
export type Diagnosis = { queue: string; observedAt: number; rows: Row[]; followUps: FollowUp[]; summary: string };
export type Outcome = { ok: true; report: Diagnosis } | { ok: false; code: string; message: string };

export type Scenario = 'saturated' | 'stuck' | 'limited' | 'steady' | 'routed' | 'thin' | 'denied' | 'failed';
export const scenarios: { value: Scenario; label: string }[] = [
  { value: 'saturated', label: 'Activity slots full, work waiting' },
  { value: 'stuck', label: 'Nothing is polling' },
  { value: 'limited', label: 'A queue limit is configured and active' },
  { value: 'steady', label: 'Two samples with the same statistics, a limit configured but not active' },
  { value: 'routed', label: 'A routed build, versions unavailable' },
  { value: 'thin', label: 'Evidence unreported or unavailable' },
  { value: 'denied', label: 'Activity queue access denied' },
  { value: 'failed', label: 'The read fails as a whole' },
];
export type TelemetryHost = 'reports' | 'silent' | 'outside' | 'denied' | 'none';
export const telemetryHosts: { value: TelemetryHost; label: string }[] = [
  { value: 'reports', label: 'Installed, the source reports an observation' },
  { value: 'silent', label: 'Installed, the source returns no observation' },
  { value: 'outside', label: 'Installed, the source reports a time outside the window' },
  { value: 'denied', label: 'Installed, this connection may not read it' },
  { value: 'none', label: 'Not installed here' },
];

export const codeText: Record<string, string> = {
  FORBIDDEN: 'This connection is not allowed to read it',
  UNAUTHENTICATED: 'The connection is not signed in',
  UNAVAILABLE: 'The server did not answer',
  UNSUPPORTED: 'This server does not offer it',
  DEADLINE_EXCEEDED: 'The read ran out of time',
  INVALID_RESPONSE: 'The answer did not match the contract',
  NOT_FOUND: 'The server does not know it',
  CONFLICT: 'The state changed',
  INVALID_INPUT: 'The input was refused',
};
/** Why a read was refused, as a sentence: the code is said after it, as a suffix. */
export const reasonText = (code: string) => (codeText[code] ?? 'The read failed').replace(/^./, (letter) => letter.toUpperCase());
export const unavailableText = (code: string) => `Unavailable: ${code}, ${(codeText[code] ?? 'the read failed').replace(/^./, (letter) => letter.toLowerCase())}`;

// A fixed clock keeps every example consistent: sample 0 is read at 9:42:10 PM.
const base = Date.UTC(2026, 10, 21, 21, 42, 10);
export const clock = (milliseconds: number) => new Date(milliseconds).toLocaleTimeString('en-GB', { timeZone: 'UTC', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const clockAt = (offsetSeconds: number) => clock(base + offsetSeconds * 1000);
export const baseTime = base;
export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;
export const milliseconds = (value: number) => (value >= 1000 ? `${(value / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} s` : `${value} ms`);
export const targetText = (target: Target) => (target.type === 'unversioned' ? 'Unversioned' : target.type === 'legacy-version' ? target.version : `${target.deployment}/${target.buildId}`);

export const findingTitle: Record<FindingCode, string> = {
  'no-recent-pollers': 'No recent pollers',
  'backlog-growing': 'Backlog grew',
  'backlog-aging': 'Backlog aged',
  'rate-limit-configured': 'Limit configured',
  'rate-limit-active': 'Rate limiting active',
  'routed-build-no-pollers': 'Routed build, no pollers',
  'insufficient-evidence': 'Not enough evidence',
  'slots-exhausted': 'Slots all in use',
  'resource-limit-reached': 'Resource limit reached',
  'downstream-latency-limit-exceeded': 'Downstream latency above limit',
};

// ---------------------------------------------------------------------------------------------
// Telemetry

const exampleLimits = { cpuUtilization: 0.85, memoryUtilization: 0.8, downstreamLatencyP95Ms: 1500 };
export const exampleMetrics = (observedAt: number, taskType: TaskType, busy = taskType === 'activity'): Metrics => ({
  source: 'Metrics source',
  observedAt,
  scheduleToStartP95Ms: busy ? 41_000 : 180,
  availableSlots: busy ? 0 : 6,
  usedSlots: busy ? 20 : 2,
  cpuUtilization: busy ? 0.93 : 0.34,
  memoryUtilization: taskType === 'activity' ? 0.61 : 0.3,
  ...(busy && { activityExecutionP95Ms: 2100, downstreamLatencyP95Ms: 1840 }),
  limits: exampleLimits,
});

/** What the telemetry operation returns for the window ending at `to`, given how the host is set up. */
export function telemetryResult(host: TelemetryHost, taskType: TaskType, to: number, busy = taskType === 'activity'): Observation<Metrics> | undefined {
  if (host === 'none') return undefined;
  if (host === 'silent') return { state: 'unreported' };
  if (host === 'denied') return { state: 'unavailable', code: 'FORBIDDEN' };
  if (host === 'outside') return { state: 'unavailable', code: 'INVALID_RESPONSE' };
  return { state: 'reported', data: exampleMetrics(to - 4000, taskType, busy) };
}

// ---------------------------------------------------------------------------------------------
// Worker Registry entries. The keys are the workers the Workers page lists, so each links.

export const slotsByWorker: Record<string, { activity: { used: number; available: number }; workflow: { used: number; available: number }; cpu: number; memory: number; heartbeatSecondsAgo: number }> = {
  'worker@lab-1': { activity: { used: 10, available: 0 }, workflow: { used: 1, available: 7 }, cpu: 0.95, memory: 0.64, heartbeatSecondsAgo: 4 },
  'worker@lab-2': { activity: { used: 10, available: 0 }, workflow: { used: 1, available: 7 }, cpu: 0.91, memory: 0.58, heartbeatSecondsAgo: 6 },
  'billing-7': { activity: { used: 0, available: 0 }, workflow: { used: 0, available: 0 }, cpu: 0, memory: 0, heartbeatSecondsAgo: 183 },
};

function workerEntries(taskType: TaskType, queue: string, scenario: Scenario): Observation<{ hasMore: boolean; entries: WorkerEntry[] }> {
  if (scenario === 'thin') return { state: 'unavailable', code: 'UNSUPPORTED' };
  if (scenario === 'stuck' || queue === 'billing') {
    return { state: 'reported', data: { hasMore: false, entries: [{ workerInstanceKey: 'billing-7', status: 'Heartbeat stopped', heartbeatTime: base - 183_000 }] } };
  }
  if (taskType === 'nexus') return { state: 'reported', data: { hasMore: false, entries: [] } };
  const kind = taskType === 'activity' ? 'activity' : 'workflow';
  const entries: WorkerEntry[] = ['worker@lab-1', 'worker@lab-2'].map((key) => {
    const facts = slotsByWorker[key];
    return { workerInstanceKey: key, status: 'Running', heartbeatTime: base - facts.heartbeatSecondsAgo * 1000, slotsUsed: facts[kind].used, slotsAvailable: facts[kind].available, cpuUtilization: facts.cpu, memoryUtilization: facts.memory };
  });
  // One worker's heartbeat carries no slot information for this task type, and one detail read is refused.
  if (scenario === 'saturated' && taskType === 'activity') {
    entries[1] = { workerInstanceKey: 'worker@lab-2', status: 'Running', detailUnavailable: 'FORBIDDEN' };
    entries[0] = { ...entries[0], slotsAvailable: undefined };
    return { state: 'reported', data: { hasMore: true, entries } };
  }
  return { state: 'reported', data: { hasMore: false, entries } };
}

// ---------------------------------------------------------------------------------------------
// Diagnosis

const stats = (backlog: string, age: string | undefined, added: number, dispatched: number, rateLimitingActive = false): Sample['statistics'] => ({ state: 'reported', data: { backlog, age, added, dispatched, rateLimitingActive } });
const orders = (buildId: string): Target => ({ type: 'version', deployment: 'orders', buildId });
const billing: Target = { type: 'version', deployment: 'billing', buildId: '2026.11.13' };

function normalSample(offset: number, over: Partial<Sample> = {}): Sample {
  return {
    observedAt: base + offset,
    statistics: stats('0', undefined, 4.2, 4.2),
    pollers: { state: 'reported', data: { count: 2, versionKnown: 2 } },
    configuration: { state: 'reported', data: {} },
    routing: { state: 'reported', data: { current: orders('2026.11.13'), ramp: { type: 'active', target: orders('2026.11.20'), percentage: 25 } } },
    versions: { state: 'reported', data: [{ target: orders('2026.11.13'), count: 1, unknown: 0 }, { target: orders('2026.11.20'), count: 1, unknown: 0 }] },
    ...over,
  };
}
const denial = (offset: number, code = 'FORBIDDEN'): Sample => {
  const gone = { state: 'unavailable' as const, code };
  return { observedAt: base + offset, statistics: gone, pollers: gone, configuration: gone, routing: gone, versions: gone };
};

function findingsFor(samples: Sample[], telemetry?: Observation<Metrics>): Finding[] {
  const last = samples.length - 1;
  const current = samples[last];
  const first = samples[0];
  const found: Finding[] = [];
  if (current.pollers.state === 'reported' && current.pollers.data.count === 0)
    found.push({ code: 'no-recent-pollers', summary: 'Temporal reported zero recent pollers for this task type.', evidence: [{ sample: last, section: 'pollers' }], nextCheck: 'Check whether the Workers are running and polling this queue and task type.' });
  const number = (value: string) => Number(value.replace(/,/g, ''));
  if (last > 0 && first.statistics.state === 'reported' && current.statistics.state === 'reported') {
    const before = first.statistics.data;
    const after = current.statistics.data;
    const evidence: Finding['evidence'] = [{ sample: 0, section: 'statistics' }, { sample: last, section: 'statistics' }];
    if (number(after.backlog) > number(before.backlog))
      found.push({ code: 'backlog-growing', summary: `Approximate backlog increased from ${before.backlog} to ${after.backlog} tasks.`, evidence, nextCheck: 'Compare schedule-to-start delay, execution slots, and dispatch limits before changing capacity.' });
    if (before.age && after.age && after.age !== before.age && number(after.backlog) > 0)
      found.push({ code: 'backlog-aging', summary: 'The approximate age of the backlog increased between samples.', evidence, nextCheck: 'Inspect the oldest waiting task and its routing before changing capacity.' });
  }
  if (current.configuration.state === 'reported' && current.configuration.data.configured !== undefined)
    found.push({ code: 'rate-limit-configured', summary: `Temporal reported a configured queue limit of ${current.configuration.data.configured} tasks per second.`, evidence: [{ sample: last, section: 'configuration' }], nextCheck: 'Check whether dispatch is consistently reaching the effective limit.' });
  if (current.statistics.state === 'reported' && current.statistics.data.rateLimitingActive)
    found.push({ code: 'rate-limit-active', summary: 'Temporal reported active dispatch rate limiting.', evidence: [{ sample: last, section: 'statistics' }], nextCheck: 'Inspect effective queue and fairness limits before changing Worker count.' });
  if (current.versions.state === 'reported')
    for (const { target, count, unknown } of current.versions.data) {
      if (target.type === 'unversioned' || count !== 0 || unknown !== 0) continue;
      found.push({ code: 'routed-build-no-pollers', summary: `Routing includes ${targetText(target)}, and Temporal reported no matching recent pollers in this observation.`, evidence: [{ sample: last, section: 'versions' }], nextCheck: 'Inspect the target build and confirm its Workers are polling this task type.' });
    }
  const waiting = current.statistics.state === 'reported' && number(current.statistics.data.backlog) > 0;
  if (waiting && telemetry?.state === 'reported') {
    const metrics = telemetry.data;
    const proof: Finding['evidence'] = [{ sample: last, section: 'telemetry' }, { sample: last, section: 'statistics' }];
    if (metrics.availableSlots === 0 && (metrics.usedSlots ?? 0) > 0)
      found.push({ code: 'slots-exhausted', summary: 'The telemetry source reported all execution slots in use while work was waiting.', evidence: proof, nextCheck: 'Check CPU, memory, and Activity execution or downstream latency to choose the capacity change.' });
    const limits = metrics.limits;
    if (limits) {
      const reached = (['cpuUtilization', 'memoryUtilization'] as const).filter((field) => limits[field] !== undefined && (metrics[field] ?? 0) >= limits[field]!);
      if (reached.length)
        found.push({ code: 'resource-limit-reached', summary: `Worker ${reached.map((field) => (field === 'cpuUtilization' ? 'CPU' : 'memory')).join(' and ')} reached the host's utilization limit while work was waiting.`, evidence: proof, nextCheck: 'Check how utilization changes with load and review per-Worker resources before raising slot limits.' });
      if (limits.downstreamLatencyP95Ms !== undefined && (metrics.downstreamLatencyP95Ms ?? 0) > limits.downstreamLatencyP95Ms)
        found.push({ code: 'downstream-latency-limit-exceeded', summary: 'Downstream P95 latency exceeded the host limit while work was waiting.', evidence: proof, nextCheck: 'Investigate the downstream dependency before increasing Activity concurrency.' });
    }
  }
  const missing: Section[] = [
    ...(current.statistics.state !== 'reported' ? (['statistics'] as const) : []),
    ...(current.pollers.state !== 'reported' ? (['pollers'] as const) : []),
    ...(current.versions.state !== 'reported' || current.versions.data.some((entry) => entry.unknown > 0) ? (['versions'] as const) : []),
  ];
  if (missing.length || !found.length)
    found.push({
      code: 'insufficient-evidence',
      summary: missing.length ? `The available observations cannot answer every capacity question (${missing.join(', ')}).` : 'These observations do not establish a capacity bottleneck.',
      evidence: (missing.length ? missing : (['statistics'] as Section[])).map((section) => ({ sample: last, section })),
      nextCheck: missing.length
        ? 'Inspect each missing observation for an access error, an unavailable server feature, or absent poller version metadata.'
        : last > 0
          ? 'Check schedule-to-start delay, Worker slot utilization, and Activity latency for this task type.'
          : 'Take a second sample to distinguish a snapshot from a trend.',
    });
  return found;
}

function rowSamples(taskType: TaskType, queue: string, scenario: Scenario, interval: number): Sample[] {
  const two = interval > 0;
  const offsets = two ? [0, interval + 40] : [0];
  const make = (offset: number, index: number): Sample => {
    if (scenario === 'denied' && taskType === 'activity') return denial(offset);
    if (scenario === 'thin')
      return {
        observedAt: base + offset,
        statistics: { state: 'unreported' },
        pollers: { state: 'unavailable', code: 'UNAVAILABLE' },
        configuration: { state: 'unreported' },
        routing: { state: 'unavailable', code: 'FORBIDDEN' },
        versions: { state: 'unavailable', code: 'FORBIDDEN' },
      };
    if (scenario === 'stuck' || queue === 'billing')
      return normalSample(offset, {
        statistics: stats('1,240', '3 min', 12, 0),
        pollers: { state: 'reported', data: { count: 0, versionKnown: 0 } },
        routing: { state: 'reported', data: { current: billing, ramp: { type: 'inactive' } } },
        versions: { state: 'reported', data: [{ target: billing, count: 0, unknown: 0 }] },
      });
    if (scenario === 'routed')
      return normalSample(offset, {
        statistics: stats('86', '12 s', 9, 8),
        versions: { state: 'reported', data: [{ target: orders('2026.11.13'), count: 0, unknown: 2 }, { target: orders('2026.11.20'), count: 0, unknown: 0 }] },
        pollers: { state: 'reported', data: { count: 2, versionKnown: 0 } },
      });
    if (taskType === 'nexus') return normalSample(offset, { statistics: stats('0', undefined, 0.2, 0.2), routing: { state: 'reported', data: { current: { type: 'unversioned' }, ramp: { type: 'inactive' } } }, versions: { state: 'reported', data: [{ target: { type: 'unversioned' }, count: 1, unknown: 0 }] }, pollers: { state: 'reported', data: { count: 1, versionKnown: 1 } } });
    if (taskType === 'workflow') return normalSample(offset);
    // The Activity queue is the one with a problem in the remaining scenarios.
    const grew = two && scenario !== 'steady';
    const backlog = grew && index === 1 ? '1,310' : '1,240';
    const age = grew && index === 1 ? '41 s' : '38 s';
    const limited = scenario === 'limited';
    return normalSample(offset, {
      statistics: stats(backlog, age, limited ? 50 : 31, limited ? 50 : 22, limited),
      configuration: { state: 'reported', data: limited ? { configured: 50, effective: 50, source: 'api' } : scenario === 'steady' ? { configured: 500, effective: 500, source: 'api' } : {} },
    });
  };
  return offsets.map(make);
}

function followUpsFor(queue: string, rows: Row[]): FollowUp[] {
  const out: FollowUp[] = [];
  for (const row of rows) {
    const latest = row.samples[row.samples.length - 1];
    for (const section of ['statistics', 'pollers', 'configuration', 'routing'] as const) if (latest[section].state !== 'unavailable') out.push({ operation: 'task-queue.section', taskType: row.taskType, section });
    if (latest.versions.state === 'reported')
      for (const { target } of latest.versions.data) if (target.type === 'version') out.push({ operation: 'deployment.describe-version', deployment: target.deployment, buildId: target.buildId });
    if (row.workers?.state === 'reported') for (const entry of row.workers.data.entries) out.push({ operation: 'worker.describe', workerInstanceKey: entry.workerInstanceKey });
  }
  return out.filter((link, index, all) => all.findIndex((other) => JSON.stringify(other) === JSON.stringify(link)) === index).slice(0, 30);
}

const typesFor = (selection: Selection): TaskType[] => (selection === 'both' ? ['workflow', 'activity'] : [selection]);

/** The report `task-queue.diagnose` would return for this input, in the chosen example. */
export function diagnose(queue: string, selection: Selection, interval: number, scenario: Scenario, host: TelemetryHost): Outcome {
  if (scenario === 'failed') return { ok: false, code: 'DEADLINE_EXCEEDED', message: 'The read ran out of time before every observation finished.' };
  const rows: Row[] = typesFor(selection).map((taskType) => {
    const samples = rowSamples(taskType, queue, scenario, interval);
    const denied = scenario === 'denied' && taskType === 'activity';
    const last = samples[samples.length - 1].observedAt;
    // Slots, CPU and memory in the example telemetry belong to the Activity queue only.
    const telemetry = denied ? undefined : telemetryResult(host, taskType, last, taskType === 'activity' && scenario !== 'stuck' && queue !== 'billing' && scenario !== 'thin' && scenario !== 'routed');
    const row: Row = { taskType, samples, findings: [] };
    if (telemetry) row.telemetry = telemetry;
    if (!denied) row.workers = workerEntries(taskType, queue, scenario);
    row.findings = findingsFor(samples, telemetry);
    return row;
  });
  const lastTime = Math.max(...rows.map((row) => row.samples[row.samples.length - 1].observedAt));
  return { ok: true, report: { queue, observedAt: lastTime + 220, rows, followUps: followUpsFor(queue, rows), summary: rows.map((row) => `${row.taskType}: ${row.findings[0].summary}`).join(' ') } };
}

// ---------------------------------------------------------------------------------------------
// Worker fleet

export type Fleet = { fleetId: string; replicas: number; revision: string };
export const fleetFor = (queue: string): Fleet => ({ fleetId: `${queue}-workers`, replicas: queue === 'billing' ? 1 : queue === 'orders' ? 6 : 3, revision: queue === 'billing' ? 'rev-8841' : 'rev-2207' });
export const fleetOutcomes: { value: string; label: string }[] = [
  { value: 'applies', label: 'Applies cleanly' },
  { value: 'changed', label: 'The fleet changed before apply' },
  { value: 'expired', label: 'The plan expired' },
  { value: 'signature', label: 'The signature does not verify' },
  { value: 'adapter', label: 'The fleet host fails after dispatch' },
  { value: 'forbidden', label: 'Preparing is not allowed' },
  { value: 'unavailable', label: 'The fleet cannot be read' },
];

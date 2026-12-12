// `task-queue.diagnose` as a page reads it: bounded observations of one queue, explained as findings
// that each cite a sample and an evidence section. A finding says what Temporal reported and does
// not prove why. A value Temporal did not report is never drawn as zero.
import type { OperationError } from 'sempiternal-web';
import type {
  DiagnosisFinding,
  DiagnosisInput,
  DiagnosisRow,
  DiagnosisSample,
} from '../operations.js';
import {
  absent,
  ageText,
  clock,
  groupDigits,
  rateText,
  taskTypeWord,
  type QueueTaskType,
} from './queue-facts.js';
import { targetWords } from './configuration.js';

export type FindingCode = DiagnosisFinding['code'];
export type FindingTone = 'danger' | 'warning' | 'neutral';

export const minimumInterval = 100;
export const maximumInterval = 10_000;
export const defaultInterval = 1000;

export const findingTitle: Readonly<Record<FindingCode, string>> = {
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

export const findingTone: Readonly<Record<FindingCode, FindingTone>> = {
  'no-recent-pollers': 'danger',
  'backlog-growing': 'warning',
  'backlog-aging': 'warning',
  'rate-limit-configured': 'neutral',
  'rate-limit-active': 'warning',
  'routed-build-no-pollers': 'warning',
  'insufficient-evidence': 'neutral',
  'slots-exhausted': 'warning',
  'resource-limit-reached': 'warning',
  'downstream-latency-limit-exceeded': 'warning',
};

export const findingCodes = Object.keys(findingTitle) as FindingCode[];

const rank: Record<FindingTone, number> = { danger: 0, warning: 1, neutral: 2 };

/** Findings in the order to read them: the ones that need action first, each group in the order given. */
export function orderedFindings(row: DiagnosisRow): DiagnosisFinding[] {
  return row.findings
    .map((finding, index) => ({ finding, index }))
    .sort(
      (a, b) =>
        rank[findingTone[a.finding.code]] - rank[findingTone[b.finding.code]] ||
        a.index - b.index,
    )
    .map(({ finding }) => finding);
}

/** `3 findings to investigate, 1 informational finding`. */
export function findingCounts(row: DiagnosisRow): string {
  const found = row.findings.map((finding) => findingTone[finding.code]);
  const attention = found.filter((tone) => tone !== 'neutral').length;
  const context = found.length - attention;
  return (
    [
      attention > 0
        ? `${attention} ${attention === 1 ? 'finding' : 'findings'} to investigate`
        : '',
      context > 0
        ? `${context} informational ${context === 1 ? 'finding' : 'findings'}`
        : '',
    ]
      .filter(Boolean)
      .join(', ') || 'No findings'
  );
}

/** What a finding cites: `Sample 1, statistics`. */
export const evidenceText = (item: DiagnosisFinding['evidence'][number]) =>
  `Sample ${item.sample}, ${item.section}`;

export type Selection = 'both' | QueueTaskType;
export type Sampling = 'snapshot' | 'two';

/** Why an interval is refused, or `undefined` when it is a whole number from 100 to 10,000. */
export function intervalProblem(
  sampling: Sampling,
  interval: number | null,
): string | undefined {
  if (sampling === 'snapshot') return undefined;
  if (interval === null)
    return 'Enter the time between the two samples, in milliseconds.';
  if (
    !Number.isInteger(interval) ||
    interval < minimumInterval ||
    interval > maximumInterval
  )
    return 'Use a whole number from 100 to 10,000 milliseconds.';
  return undefined;
}

/** The request the gateway receives: both task types leave `taskType` out. */
export function diagnosisRequest(options: {
  connectionId: string;
  namespace: string;
  taskQueue: string;
  selection: Selection;
  sampling: Sampling;
  interval: number | null;
}): DiagnosisInput {
  return {
    queue: {
      kind: 'task-queue',
      connectionId: options.connectionId,
      namespace: options.namespace,
      taskQueue: options.taskQueue,
    },
    ...(options.selection === 'both' ? {} : { taskType: options.selection }),
    sampleIntervalMs:
      options.sampling === 'snapshot' ? 0 : (options.interval ?? 0),
  };
}

/** How long the read may take: the gap between the samples is spent inside the one request. */
export const diagnosisTimeout = (intervalMs: number) =>
  Math.min(60_000, 30_000 + intervalMs);

export const codeText: Readonly<Record<string, string>> = {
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

/** Why a read was refused, as a sentence; the code is said after it as a suffix. */
export const reasonText = (code: string) =>
  (codeText[code] ?? 'The read failed').replace(/^./, (letter) =>
    letter.toUpperCase(),
  );

type Observation<Data> =
  | { state: 'reported'; data: Data }
  | { state: 'unreported' }
  | { state: 'unavailable'; code: string };

/** An observation as a cell: its value, or why there is none. */
export function show<Data>(
  found: Observation<Data>,
  text: (data: Data) => string,
): string {
  if (found.state === 'reported') return text(found.data);
  return found.state === 'unreported' ? absent : 'Unavailable';
}

const sources = {
  api: 'set through the API',
  worker: 'set by a Worker',
  system: 'a system default',
  unknown: 'source unknown',
} as const;

const measures: [string, (sample: DiagnosisSample) => string][] = [
  [
    'Approximate backlog',
    (sample) =>
      show(
        sample.statistics,
        (data) => `${groupDigits(data.approximateBacklogCount)} tasks`,
      ),
  ],
  [
    'Age of the oldest task',
    (sample) =>
      show(
        sample.statistics,
        (data) => ageText(data.approximateBacklogAge) ?? 'No age reported',
      ),
  ],
  [
    'Tasks added per second',
    (sample) => show(sample.statistics, (data) => rateText(data.tasksAddRate)),
  ],
  [
    'Tasks dispatched per second',
    (sample) =>
      show(sample.statistics, (data) => rateText(data.tasksDispatchRate)),
  ],
  [
    'Limit configured',
    (sample) =>
      show(sample.configuration, (data) =>
        data.configuredRequestsPerSecond === undefined
          ? 'None configured'
          : `${rateText(data.configuredRequestsPerSecond)} tasks per second, ${sources[data.source ?? 'unknown']}`,
      ),
  ],
  [
    'Rate limiting active now',
    (sample) =>
      show(sample.statistics, (data) =>
        data.rateLimitingActive ? 'Yes, Temporal reported it' : 'No',
      ),
  ],
  [
    'Recent pollers',
    (sample) =>
      show(
        sample.pollers,
        (data) =>
          `${data.count}, ${data.versionKnownCount} with a known version`,
      ),
  ],
  [
    'Routing, current',
    (sample) => show(sample.routing, (data) => targetWords(data.current)),
  ],
  [
    'Routing, ramp',
    (sample) =>
      show(sample.routing, (data) =>
        data.ramp.type === 'inactive'
          ? 'No ramp'
          : `${targetWords(data.ramp.target)} at ${rateText(data.ramp.percentage)}%`,
      ),
  ],
];

/** The table of observations behind a row's findings: one row per measure, one column per sample. */
export function observationRows(row: DiagnosisRow) {
  return measures.map(([measure, read], index) => ({
    id: String(index),
    measure,
    ...Object.fromEntries(
      row.samples.map((sample, position) => [`s${position}`, read(sample)]),
    ),
  }));
}

export const observationColumns = (row: DiagnosisRow) =>
  row.samples.map((sample, position) => ({
    key: `s${position}`,
    label: `Sample ${position}, ${clock(sample.observedAt)}`,
  }));

/** Two samples whose statistics are identical: a pair that does not change cannot show a steady backlog. */
export const sameStatistics = (row: DiagnosisRow) =>
  row.samples.length === 2 &&
  JSON.stringify(row.samples[0]?.statistics) ===
    JSON.stringify(row.samples[1]?.statistics);

/** The routed versions of a row's last sample, as table rows; empty when they were not reported. */
export function versionRows(sample: DiagnosisSample) {
  if (sample.versions.state !== 'reported') return [];
  return sample.versions.data.map((entry, index) => ({
    id: String(index),
    version: targetWords(entry.target),
    pollers: String(entry.count),
    unknown:
      entry.unknownPollers > 0
        ? `${entry.unknownPollers} poller${entry.unknownPollers === 1 ? '' : 's'} without version metadata`
        : 'None',
  }));
}

/** The code a row's first sample was refused with, when the whole queue was not readable. */
export function deniedCode(row: DiagnosisRow): string | undefined {
  const first = row.samples[0]?.statistics;
  return first?.state === 'unavailable' ? first.code : undefined;
}

/** The first code any sample of a row was refused with, for the one line that says why. */
export function firstUnavailable(row: DiagnosisRow): string | undefined {
  for (const sample of row.samples)
    for (const entry of [
      sample.statistics,
      sample.pollers,
      sample.configuration,
      sample.routing,
      sample.versions,
    ])
      if (entry.state === 'unavailable') return entry.code;
  return undefined;
}

export const hasUnavailable = (row: DiagnosisRow) =>
  firstUnavailable(row) !== undefined;

/** The heading's description of one row. */
export function rowDescription(
  row: DiagnosisRow,
  pageTaskType: QueueTaskType,
): string {
  const type = row.queue.taskType;
  const other =
    type === pageTaskType
      ? ''
      : `For the ${taskTypeWord[type]} queue, not this page's ${taskTypeWord[pageTaskType]} queue. `;
  return `${other}${row.samples.length === 1 ? 'One snapshot' : 'Two samples'}. ${findingCounts(row)}.`;
}

/** What a failed diagnosis says: the gateway returns a report only when it can state every row. */
export const failedDiagnosis = (error: OperationError) => ({
  message: error.message,
  code: error.code,
});

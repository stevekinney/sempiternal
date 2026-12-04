// What a batch's own answers say. `batch.list` carries the job id, its state and its start and
// close times; `batch.describe` adds the counts and what the job selects, and the operation, the
// identity that started it and the reason only in its raw `observation`, which is read here and
// left out when Temporal did not send it.

import type { BatchDescription, BatchSummary } from '../operations.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const two = (value: number) => String(value).padStart(2, '0');

/** `Nov 19, 02:00`, from a Temporal time, in UTC. The zone is said once, where the page says times are UTC. */
export function utcStamp(
  time: { seconds: string; nanos: number } | undefined,
): string | undefined {
  if (time === undefined) return undefined;
  const date = new Date(Number(time.seconds) * 1000 + time.nanos / 1e6);
  if (Number.isNaN(date.getTime())) return undefined;
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}

export type BatchState = 'Running' | 'Completed' | 'Failed' | 'Unknown';
export function stateWord(state: BatchSummary['state']): BatchState {
  switch (state) {
    case 'running':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    default:
      return 'Unknown';
  }
}

/**
 * Temporal's batch operation types, by number, as its enum numbers them. A current server sends the
 * renamed values (10 and up, such as `TERMINATE_WORKFLOW` for 13), which read as the older words.
 */
const operationByCode: Readonly<Record<number, string>> = {
  1: 'Terminate',
  2: 'Cancel',
  3: 'Signal',
  4: 'Delete',
  5: 'Reset',
  6: 'Update options',
  7: 'Unpause activities',
  8: 'Update activity options',
  9: 'Reset activities',
  10: 'Terminate activities',
  11: 'Cancel activities',
  12: 'Delete activities',
  13: 'Terminate',
  14: 'Cancel',
  15: 'Signal',
  16: 'Delete',
  17: 'Reset',
  18: 'Update options',
};

/** The operation a job runs, as a word, or `undefined` when Temporal named none. */
export function operationOf(observation: unknown): string | undefined {
  if (!isRecord(observation)) return undefined;
  const { operationType } = observation;
  if (typeof operationType === 'number') return operationByCode[operationType];
  if (typeof operationType === 'string') {
    if (
      operationType === 'BATCH_OPERATION_TYPE_UPDATE_WORKFLOW_EXECUTION_OPTIONS'
    )
      return 'Update options';
    const word = operationType
      .replace(/^BATCH_OPERATION_TYPE_/, '')
      .replace(/_WORKFLOW$/, '')
      .toLowerCase()
      .replace(/_/g, ' ');
    return word === '' || word === 'unspecified'
      ? undefined
      : word.charAt(0).toUpperCase() + word.slice(1);
  }
  return undefined;
}

const text = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : undefined;

export type Progress = {
  total: number;
  completed: number;
  failed: number;
};

export type DescribedBatch = {
  jobId: string;
  state: BatchState;
  operation: string | undefined;
  progress: Progress;
  target: BatchDescription['target'];
  startedBy: string | undefined;
  reason: string | undefined;
  startedAt: string | undefined;
  closedAt: string | undefined;
};

const count = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function describedBatch(
  description: BatchDescription,
  summary?: BatchSummary,
): DescribedBatch {
  const observation = description.observation;
  const seconds = (key: string) => {
    const value = isRecord(observation) ? observation[key] : undefined;
    return isRecord(value) &&
      (typeof value.seconds === 'string' || typeof value.seconds === 'number')
      ? {
          seconds: String(value.seconds),
          nanos: typeof value.nanos === 'number' ? value.nanos : 0,
        }
      : undefined;
  };
  return {
    jobId: description.jobId,
    state: stateWord(description.state),
    operation: operationOf(observation),
    progress: {
      total: count(description.totalOperationCount),
      completed: count(description.completeOperationCount),
      failed: count(description.failureOperationCount),
    },
    target: description.target,
    startedBy: isRecord(observation) ? text(observation.identity) : undefined,
    reason: isRecord(observation) ? text(observation.reason) : undefined,
    startedAt: utcStamp(summary?.startedAt ?? seconds('startTime')),
    closedAt: utcStamp(summary?.closedAt ?? seconds('closeTime')),
  };
}

/**
 * How many runs the job has handled: Temporal's complete count is the runs that succeeded, so a run
 * that failed was handled too and is counted with them.
 */
export const handledCount = (progress: Progress) =>
  progress.completed + progress.failed;

export const handledText = (progress: Progress) =>
  `${handledCount(progress).toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}`;

/**
 * The meter's verdict for a finished job: red when it finished with failures, green when clean. Its
 * words say how it went and never that it finished, which the state badge already says. A job that
 * failed with no failed runs counted has none, so the Failed badge is not contradicted.
 */
export function verdictOf(state: string, failed: number) {
  if (state !== 'Completed' && state !== 'Failed') return undefined;
  if (state === 'Failed' && failed === 0) return undefined;
  return failed > 0
    ? { level: 'high' as const, label: `${failed} failed` }
    : { level: 'optimum' as const, label: 'No failures' };
}

// What the workers pages say about one worker, from its registry listing and, where the page read
// it, its description. The listing names the worker and its build; the heartbeat, with the slots
// and the host's CPU and memory, is in the description only. A fact the registry did not give is
// `Not reported` and never zero.
import type { OperationError } from 'sempiternal-web';
import {
  hostOf,
  preciseMilliseconds,
  slotsOf,
  stoppedFirst,
  workerBuild,
  workerState,
  type Slots,
  type WorkerState,
} from '../../../lib/worker-facts.js';
import { agoText, durationText } from '../../task-queue/lib/queue-facts.js';
import type { WorkerDescription, WorkerSummary } from '../operations.js';

export type WorkerRow = {
  id: string;
  key: string;
  identity: string;
  taskQueue: string;
  build: string | undefined;
  /** The deployment the build belongs to, when the worker's version names one. */
  deployment: string | undefined;
  state: WorkerState;
  /** When the last heartbeat came, in milliseconds; absent when none was reported. */
  heartbeatAt: number | undefined;
  /** `4 s ago`; absent when no heartbeat was reported. */
  heartbeatAgo: string | undefined;
  /** `4 s`, the same age without `ago`; absent when no heartbeat was reported. */
  heartbeatAge: string | undefined;
  workflow: Slots | undefined;
  activity: Slots | undefined;
  cpu: number | undefined;
  memory: number | undefined;
  /** The code the description was refused with, when only the listing is known. */
  unread: string | undefined;
};

export type Detail =
  | { kind: 'read'; description: WorkerDescription }
  | { kind: 'failed'; error: OperationError }
  | { kind: 'none' };

const record = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** One row from a listing and what reading its description gave. */
export function workerRow(
  summary: WorkerSummary,
  detail: Detail,
  now: number,
): WorkerRow {
  const described =
    detail.kind === 'read' ? detail.description.heartbeat : undefined;
  const heartbeatAt =
    described?.heartbeatTime === undefined
      ? undefined
      : preciseMilliseconds(described.heartbeatTime);
  // The server's own elapsed time is the age when it gave one; otherwise the age is read against now.
  const age =
    described?.elapsedSinceLastHeartbeat !== undefined
      ? preciseMilliseconds(described.elapsedSinceLastHeartbeat)
      : heartbeatAt === undefined
        ? undefined
        : now - heartbeatAt;
  const observation = described?.observation ?? summary.observation;
  const version = record(observation.deploymentVersion);
  return {
    id: summary.workerInstanceKey,
    key: summary.workerInstanceKey,
    identity: summary.workerIdentity,
    taskQueue: summary.taskQueue,
    build: workerBuild(observation),
    deployment:
      typeof version?.deploymentName === 'string' &&
      version.deploymentName !== ''
        ? version.deploymentName
        : undefined,
    state: workerState(described?.status ?? summary.status, age),
    heartbeatAt,
    heartbeatAgo: age === undefined ? undefined : agoText(age),
    heartbeatAge: age === undefined ? undefined : durationText(age),
    workflow:
      described === undefined
        ? undefined
        : slotsOf(described.observation, 'workflow'),
    activity:
      described === undefined
        ? undefined
        : slotsOf(described.observation, 'activity'),
    cpu:
      described === undefined ? undefined : hostOf(described.observation).cpu,
    memory:
      described === undefined
        ? undefined
        : hostOf(described.observation).memory,
    unread: detail.kind === 'failed' ? detail.error.code : undefined,
  };
}

/** The workers, those whose heartbeat stopped first. */
export function orderedRows(
  entries: readonly { summary: WorkerSummary; detail: Detail }[],
  now: number,
): WorkerRow[] {
  return stoppedFirst(
    entries.map(({ summary, detail }) => workerRow(summary, detail, now)),
  );
}

/** Whether a worker reports nothing about its capacity: a stopped worker's last heartbeat is not its capacity now. */
export const reportsCapacity = (row: WorkerRow) =>
  row.state !== 'Heartbeat stopped' &&
  (row.workflow !== undefined ||
    row.activity !== undefined ||
    row.cpu !== undefined ||
    row.memory !== undefined);

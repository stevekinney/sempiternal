// What a worker is doing, as the registry lets a page say it. The registry reports a status
// (running, shutting down, shut down) and the time of the worker's last heartbeat. A worker that
// stopped sending heartbeats without shutting down (a killed process) keeps the status it had, so
// "Heartbeat stopped" is derived here, from the age of the last heartbeat, and is not a status the
// server reports.
import type { PreciseTime, WireRecord } from 'sempiternal-web';

/**
 * A running worker whose last heartbeat is older than this has stopped heartbeating. SDKs send one
 * about every 60 seconds, so this is two and a half intervals: late enough that a healthy worker
 * between two heartbeats is never called stopped.
 */
export const heartbeatStoppedAfterMs = 150_000;

export type WorkerState =
  'Running' | 'Shutting down' | 'Shut down' | 'Heartbeat stopped' | 'Unknown';

const words: Readonly<Record<string, WorkerState>> = {
  running: 'Running',
  'shutting-down': 'Shutting down',
  shutdown: 'Shut down',
};

/** The milliseconds a precise time stands for. */
export const preciseMilliseconds = (time: PreciseTime) =>
  Number(time.seconds) * 1000 + time.nanos / 1_000_000;

/**
 * The state a worker is in. `heartbeatAgeMs` is how long ago its last heartbeat was, or `undefined`
 * when the registry reported none, in which case the status stands as the registry gave it.
 */
export function workerState(
  status: string,
  heartbeatAgeMs: number | undefined,
): WorkerState {
  const word = words[status] ?? 'Unknown';
  if (
    word === 'Running' &&
    heartbeatAgeMs !== undefined &&
    heartbeatAgeMs > heartbeatStoppedAfterMs
  )
    return 'Heartbeat stopped';
  return word;
}

/** Heartbeat-stopped workers sort first, then the rest in the order the registry gave. */
export function stoppedFirst<Row extends { state: WorkerState }>(
  rows: Row[],
): Row[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        Number(b.row.state === 'Heartbeat stopped') -
          Number(a.row.state === 'Heartbeat stopped') || a.index - b.index,
    )
    .map(({ row }) => row);
}

const record = (value: unknown): WireRecord | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as WireRecord)
    : undefined;

/** The build a worker runs, read from the deployment version of its listing or heartbeat. */
export function workerBuild(observation: WireRecord): string | undefined {
  const build = record(observation.deploymentVersion)?.buildId;
  return typeof build === 'string' && build !== '' ? build : undefined;
}

export type Slots = { used: number; available: number };

const count = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) ? value : 0;

/**
 * One kind of slot a worker's heartbeat reports. Protobuf leaves a zero out, so a slots record with
 * no `currentUsedSlots` has none in use. A record the heartbeat does not carry is not reported, and
 * an available count of -1 means the worker did not say how many are free.
 */
export function slotsOf(
  heartbeat: WireRecord,
  kind: 'workflow' | 'activity',
): Slots | undefined {
  const info = record(heartbeat[`${kind}TaskSlotsInfo`]);
  if (info === undefined) return undefined;
  const available = info.currentAvailableSlots;
  if (typeof available === 'number' && available < 0) return undefined;
  return { used: count(info.currentUsedSlots), available: count(available) };
}

/** The host utilisation a heartbeat reports, each as a ratio from 0 to 1, or `undefined` when absent. */
export function hostOf(heartbeat: WireRecord): {
  cpu: number | undefined;
  memory: number | undefined;
} {
  const host = record(heartbeat.hostInfo);
  const ratio = (value: unknown) =>
    typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined;
  return {
    cpu: ratio(host?.currentHostCpuUsage),
    memory: ratio(host?.currentHostMemUsage),
  };
}

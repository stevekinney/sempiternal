// The pollers a queue reports, and which listed worker each one is. A poller carries the identity
// its worker gave and, when the worker is versioned, its build; it does not carry the worker's
// instance key. Two workers can share an identity, so a poller is linked to a worker only when
// exactly one listed worker matches it.
import type { TaskQueueSection, WireRecord } from 'sempiternal-web';
import { absent, agoText, rateText, type PollerFacts } from './queue-facts.js';

type Poller = TaskQueueSection<'pollers'>['pollers'][number];

export type ListedWorker = {
  workerInstanceKey: string;
  workerIdentity: string;
  /** The build the worker runs, when it is versioned. */
  build: string | undefined;
  /** When the worker started, in milliseconds. */
  startedAt: number | undefined;
};

export type PollerRow = {
  id: string;
  /** What the first column names: the worker's key where it is known, the identity otherwise. */
  header: string;
  workerKey: string | undefined;
  /** The identity, muted under a key; absent when the identity is the header itself. */
  identity: string | undefined;
  build: string | undefined;
  /** The deployment the build belongs to, when the poller names one. */
  deployment: string | undefined;
  lastPoll: string;
  rate: string;
};

const record = (value: unknown): WireRecord | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as WireRecord)
    : undefined;

/** The build a poller runs, from its deployment options or, on an older server, its version capabilities. */
export function pollerBuild(poller: Poller): string | undefined {
  const modern = record(poller.observation.deploymentOptions)?.buildId;
  if (typeof modern === 'string' && modern !== '') return modern;
  const legacy = record(poller.observation.workerVersionCapabilities)?.buildId;
  return typeof legacy === 'string' && legacy !== '' ? legacy : undefined;
}

/** The deployment a versioned poller belongs to. */
export function pollerDeployment(poller: Poller): string | undefined {
  const name = record(poller.observation.deploymentOptions)?.deploymentName;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

const millisecondsOf = (
  time: { seconds: string; nanos: number } | undefined,
) =>
  time === undefined
    ? undefined
    : Number(time.seconds) * 1000 + time.nanos / 1_000_000;

/** The pollers' count and the newest poll, for the headline. */
export function pollerFacts(pollers: Poller[]): PollerFacts {
  const times = pollers
    .map((poller) => millisecondsOf(poller.lastAccessTime))
    .filter((time): time is number => time !== undefined);
  return {
    count: pollers.length,
    lastPollAt: times.length === 0 ? undefined : Math.max(...times),
  };
}

/** The one listed worker a poller is, or `undefined` when none or several match. */
export function matchWorker(
  poller: Poller,
  workers: readonly ListedWorker[],
): ListedWorker | undefined {
  const build = pollerBuild(poller);
  const matches = workers.filter(
    (worker) =>
      worker.workerIdentity === poller.identity &&
      (build === undefined || worker.build === build),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/** The rows of the pollers table, the most recent poll first. */
export function pollerRows(
  pollers: Poller[],
  workers: readonly ListedWorker[],
  now: number,
): PollerRow[] {
  return pollers
    .map((poller, index) => ({ poller, index }))
    .sort(
      (a, b) =>
        (millisecondsOf(b.poller.lastAccessTime) ?? 0) -
        (millisecondsOf(a.poller.lastAccessTime) ?? 0),
    )
    .map(({ poller, index }) => {
      const worker = matchWorker(poller, workers);
      const at = millisecondsOf(poller.lastAccessTime);
      return {
        id: String(index),
        header: worker?.workerInstanceKey ?? poller.identity,
        workerKey: worker?.workerInstanceKey,
        identity: worker === undefined ? undefined : poller.identity,
        build: pollerBuild(poller),
        deployment: pollerDeployment(poller),
        lastPoll: at === undefined ? absent : agoText(now - at),
        rate: `${rateText(poller.ratePerSecond)} per second`,
      };
    });
}

/** The worker most recently started on a queue: the last one the registry knows when nothing polls. */
export function lastKnownWorker(
  workers: readonly ListedWorker[],
): ListedWorker | undefined {
  return [...workers].sort(
    (a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0),
  )[0];
}

// What one `connection.status` snapshot says, turned into the words and counts the page shows.
// Pure, so each rule has a unit test.

import { localTime } from '../../../lib/time.js';

/** The most Task Queues and exact Runs one snapshot may sample, as `connection.status` allows. */
export const maxStatusQueues = 4;
export const maxStatusRuns = 8;
/** How many of each the first snapshot picks before anyone chooses. */
export const defaultQueues = 3;
export const defaultRuns = 5;

/** What each code a child read can fail with means for that one child, in the page's words. */
export const statusCodeText: Readonly<Record<string, string>> = {
  FORBIDDEN: 'This connection is not allowed to read it',
  NOT_FOUND: 'The server does not know this run',
  DEADLINE_EXCEEDED: 'The read ran out of time',
  UNAVAILABLE: 'The server did not answer',
  UNAUTHENTICATED: 'The connection is not signed in',
  UNSUPPORTED: 'The server does not implement this read',
  INTERNAL: 'The read failed inside the host',
};
export const codeSentence = (code: string | undefined) =>
  code === undefined
    ? 'The read failed'
    : (statusCodeText[code] ?? 'The read failed');

type ChildState = 'observed' | 'unavailable' | 'host-configuration-required';

/** How many child reads answered, needed host configuration, or failed. */
export function tally(children: readonly { state: ChildState }[]) {
  return {
    total: children.length,
    answered: children.filter((child) => child.state === 'observed').length,
    needsHost: children.filter(
      (child) => child.state === 'host-configuration-required',
    ).length,
    failed: children.filter((child) => child.state === 'unavailable').length,
  };
}

/**
 * How the snapshot reads at a glance. Nothing answered is danger, a failed read or check is a
 * warning, a host that only needs configuration is neutral because it is not a failure, and
 * everything answering is online.
 */
export function snapshotTone(
  counts: {
    total: number;
    answered: number;
    failed: number;
    needsHost: number;
  },
  failingCheck: boolean,
): 'online' | 'warning' | 'danger' | 'neutral' {
  if (counts.total > 0 && counts.answered === 0 && counts.failed > 0)
    return 'danger';
  if (counts.failed > 0 || failingCheck) return 'warning';
  if (counts.needsHost > 0) return 'neutral';
  return 'online';
}

export const headline = (answered: number, total: number) =>
  `${answered} of ${total} reads answered`;

/** `Completed`, `Continued as new`: the status as a sentence-case word. */
export function statusWord(status: string): string {
  const spaced = status.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A span as a quiet number: `3 s`, `14 min`, `2 hr`. */
export function spanText(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr`;
}

type Statistics = {
  approximateBacklogCount: string;
  approximateBacklogAge?: { seconds: string; nanos: number } | undefined;
};
type Reported<Data> =
  { state: 'reported'; data: Data } | { state: 'unreported' | 'unavailable' };

/** What a Task Queue diagnosis found: its summary, its pollers and its backlog, each only if reported. */
export function queueFindings(diagnosis: {
  summary: string;
  rows: readonly {
    samples: readonly {
      statistics: Reported<Statistics>;
      pollers: Reported<{ count: number }>;
    }[];
  }[];
}) {
  const sample = diagnosis.rows[0]?.samples.at(-1);
  const statistics =
    sample?.statistics.state === 'reported'
      ? sample.statistics.data
      : undefined;
  const pollers =
    sample?.pollers.state === 'reported'
      ? sample.pollers.data.count
      : undefined;
  const age = statistics?.approximateBacklogAge;
  const ageMilliseconds =
    age === undefined
      ? undefined
      : Number(age.seconds) * 1000 + age.nanos / 1_000_000;
  return {
    summary: diagnosis.summary,
    pollers,
    backlog:
      statistics === undefined
        ? undefined
        : `${Number(statistics.approximateBacklogCount).toLocaleString('en-US')} waiting${
            ageMilliseconds === undefined
              ? ''
              : `, oldest ${spanText(ageMilliseconds)}`
          }`,
  };
}

/** `closed 1:14:46 AM` or `still open`, from a run's own close time. */
export function closedText(
  closeTime: { seconds: string; nanos: number } | undefined,
): string {
  if (closeTime === undefined) return 'still open';
  return `closed ${localTime(Number(closeTime.seconds) * 1000 + closeTime.nanos / 1_000_000, true)}`;
}

export const checkLabels: Readonly<Record<string, string>> = {
  connectivity: 'Connectivity',
  tls: 'TLS',
  auth: 'Authentication',
  namespace: 'Namespace',
  codec: 'Codec',
};
export const checkWord = (status: 'pass' | 'fail' | 'skip') =>
  status === 'pass' ? 'Pass' : status === 'fail' ? 'Fail' : 'Skipped';

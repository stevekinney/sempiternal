// What one `connection.status` snapshot says, turned into the words and counts the page shows.
// Pure, so each rule has a unit test.

import { localTime } from '../../../lib/time.js';
import { taskTypeWord } from '../../task-queue/lib/queue-facts.js';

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

/** The same sentences for a group that failed alike, so one line can speak for every row. */
export const statusCodeTextMany: Readonly<Record<string, string>> = {
  FORBIDDEN: 'This connection is not allowed to read them',
  NOT_FOUND: 'The server does not know these runs',
  DEADLINE_EXCEEDED: 'The reads ran out of time',
  UNAVAILABLE: 'The server did not answer',
  UNAUTHENTICATED: 'The connection is not signed in',
  UNSUPPORTED: 'The server does not implement these reads',
  INTERNAL: 'The reads failed inside the host',
};
export const codeSentenceMany = (code: string | undefined) =>
  code === undefined
    ? 'The reads failed'
    : (statusCodeTextMany[code] ?? 'The reads failed');

/**
 * The one code every row of a table failed with, when there are at least two rows and none
 * answered alike. A table like that says it once instead of printing it on every row. A mix of
 * codes, or a row that answered, leaves each row to say its own.
 */
export function sharedFailureCode(
  rows: readonly { observed: boolean; code: string }[],
): string | undefined {
  if (rows.length < 2) return undefined;
  const first = rows[0];
  if (first === undefined || first.observed) return undefined;
  return rows.every((row) => !row.observed && row.code === first.code)
    ? first.code
    : undefined;
}

/**
 * The words beside the snapshot's number. A tone that is not online needs a reason, and the two
 * readings that carry none of their own in the headline (a check failed while every read answered,
 * and a host with no doctor handler) are named here, where the dot is.
 */
export function snapshotLabel(
  number: number,
  counts: { failed: number; needsHost: number },
  failingCheck: boolean,
): string {
  if (counts.failed === 0 && failingCheck)
    return `Snapshot ${number}, a check failed`;
  if (counts.failed === 0 && counts.needsHost > 0)
    return `Snapshot ${number}, no doctor handler`;
  return `Snapshot ${number}`;
}

export type FoundSegment = { text: string; identifier: boolean };

const addressPattern =
  /(?:\b\d{1,3}(?:\.\d{1,3}){3}|\blocalhost|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+|\[[0-9a-f:]+\]):\d{1,5}\b/giu;

/**
 * A line a diagnosis wrote, cut so every address and the namespace it names can be set in
 * monospace like every other identifier the page prints. An address is `host:port`; the namespace
 * is the page's own, matched only where the line says `namespace` right before it, so the word
 * `default` in "by default" stays prose.
 */
export function foundSegments(text: string, namespace: string): FoundSegment[] {
  const found: { start: number; end: number }[] = [];
  for (const match of text.matchAll(addressPattern))
    found.push({ start: match.index, end: match.index + match[0].length });
  if (namespace !== '') {
    const escaped = namespace.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const own = new RegExp(`(?<=\\bnamespace\\s)${escaped}(?![\\w.-])`, 'giu');
    for (const match of text.matchAll(own)) {
      const start = match.index;
      const end = start + match[0].length;
      if (!found.some((span) => start < span.end && end > span.start))
        found.push({ start, end });
    }
  }
  found.sort((a, b) => a.start - b.start);
  const segments: FoundSegment[] = [];
  let cursor = 0;
  for (const span of found) {
    if (span.start > cursor)
      segments.push({
        text: text.slice(cursor, span.start),
        identifier: false,
      });
    segments.push({ text: text.slice(span.start, span.end), identifier: true });
    cursor = span.end;
  }
  if (cursor < text.length)
    segments.push({ text: text.slice(cursor), identifier: false });
  return segments;
}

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
    queue?: { taskType: 'workflow' | 'activity' | 'nexus' };
    findings?: readonly { summary: string }[];
    samples: readonly {
      statistics: Reported<Statistics>;
      pollers: Reported<{ count: number }>;
    }[];
  }[];
}) {
  // Each task type is its own row, so each says its own pollers and backlog: a workflow-only queue
  // has Workflow pollers and none for Activity, and one count cannot say which it describes. A
  // count the row did not report is `undefined`, which is not zero.
  const counts = diagnosis.rows.map((row) => {
    const sample = row.samples.at(-1);
    const statistics =
      sample?.statistics.state === 'reported'
        ? sample.statistics.data
        : undefined;
    const age = statistics?.approximateBacklogAge;
    const ageMilliseconds =
      age === undefined
        ? undefined
        : Number(age.seconds) * 1000 + age.nanos / 1_000_000;
    return {
      taskType: row.queue?.taskType,
      pollers:
        sample?.pollers.state === 'reported'
          ? sample.pollers.data.count
          : undefined,
      backlog:
        statistics === undefined
          ? undefined
          : `${Number(statistics.approximateBacklogCount).toLocaleString('en-US')} waiting${
              ageMilliseconds === undefined ||
              statistics.approximateBacklogCount === '0'
                ? ''
                : `, oldest ${spanText(ageMilliseconds)}`
            }`,
    };
  });
  // The gateway joins one hedged sentence per task type behind raw keys; worded from the rows, the
  // same sentence is said once and a differing one is named by its task type.
  const sentences = diagnosis.rows.flatMap((row) => {
    const sentence = row.findings?.[0]?.summary;
    return sentence === undefined
      ? []
      : [{ sentence, taskType: row.queue?.taskType }];
  });
  const summary =
    sentences.length === 0
      ? diagnosis.summary
      : sentences.every((entry) => entry.sentence === sentences[0]?.sentence)
        ? (sentences[0]?.sentence ?? diagnosis.summary)
        : sentences
            .map(({ sentence, taskType }) =>
              taskType === undefined
                ? sentence
                : `${taskTypeWord[taskType]}: ${sentence}`,
            )
            .join(' ');
  return { summary, counts };
}

/**
 * `closed 1:14:46 AM`, or `closed Nov 24, 1:14:46 AM` when it closed on an earlier day, from a
 * run's own close time. A run with none is open, which its status badge already says, so there
 * is no sentence for it.
 */
export function closedText(
  closeTime: { seconds: string; nanos: number } | undefined,
  now = Date.now(),
): string | undefined {
  if (closeTime === undefined) return undefined;
  const at = Number(closeTime.seconds) * 1000 + closeTime.nanos / 1_000_000;
  const date = new Date(at);
  const sameDay = date.toDateString() === new Date(now).toDateString();
  const day = sameDay
    ? ''
    : `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, `;
  return `closed ${day}${localTime(at, true)}`;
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

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * The Connection section's verdict, said from what each check actually reported: failures first and
 * named, then what passed, then what was skipped (a skipped check did not run, so it is never
 * counted as passed or failed).
 */
export function connectionVerdict(
  checks: readonly { label: string; status: 'pass' | 'fail' | 'skip' }[],
  ok = true,
): string {
  const failed = checks.filter((check) => check.status === 'fail');
  const passed = checks.filter((check) => check.status === 'pass').length;
  const skipped = checks.filter((check) => check.status === 'skip').length;
  if (checks.length === 0) return 'Doctor answered without reporting a check.';
  const rest = [
    passed > 0 ? `${passed} passed` : undefined,
    skipped > 0 ? `${skipped} skipped, not failed` : undefined,
  ].filter((part): part is string => part !== undefined);
  if (!ok && failed.length === 0) {
    const head = 'Doctor reported a problem without naming a failed check.';
    return rest.length === 0 ? head : `${head} ${rest.join(', ')}.`;
  }
  if (failed.length > 0) {
    const head = `${plural(failed.length, 'check', 'checks')} failed: ${failed
      .map((check) => check.label)
      .join(', ')}.`;
    return rest.length === 0 ? head : `${head} ${rest.join(', ')}.`;
  }
  if (passed === 0) {
    return `No check ran. ${plural(skipped, 'was', 'were')} skipped.`;
  }
  if (skipped === 0) {
    return passed === 1
      ? 'The one check passed.'
      : `All ${passed} checks passed.`;
  }
  // Short enough for one line on a phone, so the page below does not move when it replaces the
  // placeholder's line.
  return passed === 1
    ? `The one check that ran passed, ${skipped} skipped.`
    : `All ${passed} checks that ran passed, ${skipped} skipped.`;
}

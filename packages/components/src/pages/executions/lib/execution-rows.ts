// What one row of the table shows, read from a `workflow.search` entry: the status word, how long
// the run took or has taken, and the Search Attributes the page reads off the row itself.
import {
  approximateMilliseconds,
  referenceKey,
  type WireValue,
  type WorkflowExecution,
} from 'temporal-web';
import { interpretPayload } from 'temporal-web/codecs';
import type { z } from 'zod';
import type { searchWorkflows } from '../operations.js';

export type SearchEntry = z.output<
  typeof searchWorkflows.output
>['entries'][number];

const statusWords: Record<string, string> = {
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  canceled: 'Canceled',
  terminated: 'Terminated',
  'continued-as-new': 'Continued as new',
  'timed-out': 'Timed out',
  paused: 'Paused',
};

/** The word a status goes by everywhere on this page. A status the server did not name is `Unknown`. */
export function statusWord(status: string): string {
  return Object.hasOwn(statusWords, status)
    ? (statusWords[status] as string)
    : 'Unknown';
}

/** The last six characters of a Run ID, which is how the table names a run. */
export function shortRun(runId: string): string {
  return `…${runId.slice(-6)}`;
}

/** A length of time the way the design writes it: 840 ms, 2.40 s, 14 min, 3 h, 6 days. */
export function durationText(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  if (milliseconds < 60_000)
    return `${(milliseconds / 1000).toFixed(milliseconds < 10_000 ? 2 : 1)} s`;
  if (milliseconds < 2 * 3_600_000)
    return `${Math.round(milliseconds / 60_000)} min`;
  if (milliseconds < 2 * 86_400_000)
    return `${Math.round(milliseconds / 3_600_000)} h`;
  return `${Math.round(milliseconds / 86_400_000)} days`;
}

/**
 * How long a run took (start to close) or has been running (start to `now`). A row with no start
 * time has no duration, and the cell is left empty rather than showing zero.
 */
export function rowDuration(
  entry: Pick<SearchEntry, 'startTime' | 'closeTime'>,
  now: number,
): string {
  if (entry.startTime === undefined) return '';
  const start = approximateMilliseconds(entry.startTime);
  const end =
    entry.closeTime === undefined
      ? now
      : approximateMilliseconds(entry.closeTime);
  return durationText(end - start);
}

export type ExecutionRow = {
  id: string;
  execution: WorkflowExecution;
  workflowId: string;
  runId: string;
  run: string;
  type: string;
  status: string;
  duration: string;
  entry: SearchEntry;
};

export function toRow(entry: SearchEntry, now: number): ExecutionRow {
  return {
    id: referenceKey(entry.execution),
    execution: entry.execution,
    workflowId: entry.execution.workflowId,
    runId: entry.execution.runId,
    run: shortRun(entry.execution.runId),
    type: entry.workflowType ?? '',
    status: statusWord(entry.status),
    duration: rowDuration(entry, now),
    entry,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A Search Attribute the server reported on a row, decoded from its payload. Only the plain
 * encodings are interpreted; anything else is absent here, never guessed.
 */
export function rowAttribute(
  entry: Pick<SearchEntry, 'observation'>,
  name: string,
): WireValue | undefined {
  const attributes: unknown = entry.observation.searchAttributes;
  if (!isRecord(attributes)) return undefined;
  const fields: unknown = attributes.indexedFields;
  if (!isRecord(fields) || !Object.hasOwn(fields, name)) return undefined;
  const payload = fields[name];
  if (!isRecord(payload)) return undefined;
  const interpreted = interpretPayload(
    payload as Parameters<typeof interpretPayload>[0],
  );
  return interpreted.state === 'interpreted' ? interpreted.value : undefined;
}

export type PinnedVersion = { deployment: string; build: string };

/** `<deployment>:<build>`, split at the last colon so a deployment name may hold one. */
export function parseVersion(value: string): PinnedVersion | undefined {
  const at = value.lastIndexOf(':');
  if (at <= 0 || at === value.length - 1) return undefined;
  return { deployment: value.slice(0, at), build: value.slice(at + 1) };
}

/** The Worker Deployment Version each row reports, in the order the rows are listed, each once. */
export function pinnedVersions(
  entries: readonly Pick<SearchEntry, 'observation'>[],
): PinnedVersion[] {
  const seen = new Set<string>();
  const found: PinnedVersion[] = [];
  for (const entry of entries) {
    const value = rowAttribute(entry, 'TemporalWorkerDeploymentVersion');
    if (typeof value !== 'string' || seen.has(value)) continue;
    seen.add(value);
    const version = parseVersion(value);
    if (version !== undefined) found.push(version);
  }
  return found;
}

/** The value a query compares one attribute to with `=`, in single or double quotes. */
export function queryEquals(
  query: string,
  attribute: string,
): string | undefined {
  const pattern = new RegExp(
    `(?<![\\w.])${attribute}\\s*=\\s*(?:'((?:\\\\.|[^'\\\\])*)'|"((?:\\\\.|[^"\\\\])*)")`,
    'i',
  );
  const match = pattern.exec(query);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : value.replace(/\\(.)/g, '$1');
}

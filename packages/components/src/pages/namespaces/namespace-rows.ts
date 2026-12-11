import { approximateMilliseconds } from 'sempiternal-web';
import type { namespaceOperations } from 'sempiternal-web';
import type { z } from 'zod';

type Description = z.output<
  typeof namespaceOperations.list.output
>['entries'][number];

/** The words the page uses for a namespace's lifecycle state. */
export type NamespaceState =
  'Registered' | 'Deleting' | 'Deprecated' | 'Unknown';

export type NamespaceRow = {
  /** The row's identity: the namespace name, which is exact and unique on a connection. */
  id: string;
  name: string;
  state: NamespaceState;
  retention: string;
  /** The address history is archived to, or an empty string when archival is off. */
  archivalUri: string;
  archival: 'on' | 'off' | 'not-reported';
  description: string;
};

/**
 * Temporal's namespace state `deleted` is what a namespace reports while the reclaim of its data
 * runs, so the page calls it Deleting. A namespace the server has not described is Unknown, never
 * assumed to be registered.
 */
export function stateWord(state: Description['namespaceInfo']['state']) {
  if (state === 'registered') return 'Registered';
  if (state === 'deleted') return 'Deleting';
  if (state === 'deprecated') return 'Deprecated';
  return 'Unknown';
}

const units = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000],
] as const;

/** `3 days`, `36 hours`, `90 seconds`: the largest unit that divides the retention exactly. */
export function formatRetention(retention: Description['retention']): string {
  if (retention === undefined) return 'Not reported';
  const milliseconds = approximateMilliseconds(retention);
  if (milliseconds <= 0) return 'Not reported';
  for (const [unit, size] of units) {
    if (milliseconds % size === 0) {
      const count = milliseconds / size;
      return `${count.toLocaleString('en-US')} ${unit}${count === 1 ? '' : 's'}`;
    }
  }
  return `${(milliseconds / 1000).toLocaleString('en-US')} seconds`;
}

export function toNamespaceRow(entry: Description): NamespaceRow {
  const { historyArchival } = entry;
  return {
    id: entry.namespaceInfo.name,
    name: entry.namespaceInfo.name,
    state: stateWord(entry.namespaceInfo.state),
    retention: formatRetention(entry.retention),
    archivalUri:
      historyArchival.state === 'enabled' ? (historyArchival.uri ?? '') : '',
    archival:
      historyArchival.state === 'enabled'
        ? 'on'
        : historyArchival.state === 'disabled'
          ? 'off'
          : 'not-reported',
    description: entry.namespaceInfo.description,
  };
}

/** Rows in a stable order: the remembered order the server gave is not guaranteed, so sort by name. */
export function toNamespaceRows(entries: readonly Description[]) {
  return entries
    .map(toNamespaceRow)
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** A namespace can be reviewed for deletion unless it is already going or its state is unknown. */
export function canReviewDelete(row: Pick<NamespaceRow, 'state'>): boolean {
  return row.state === 'Registered' || row.state === 'Deprecated';
}

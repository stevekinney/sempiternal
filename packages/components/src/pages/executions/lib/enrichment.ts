// How one row of a view run shows its exact-Run details. A row can have details, can have been
// refused or missing, or can fall beyond the 20 rows each page describes. They look different on
// purpose, and a row that is not authorized or not found is still a row of the view.
import { approximateMilliseconds } from 'sempiternal-web';
import type { ViewRunPage } from '../operations.js';
import { durationText } from './execution-rows.js';

export type Detail = ViewRunPage['enriched'][number];

export type RowDetail =
  | { state: 'observed'; text: string }
  | { state: 'unavailable'; code: string }
  | { state: 'not-requested' };

export const codeLabels: Record<string, string> = {
  FORBIDDEN: 'Not authorized',
  NOT_FOUND: 'Not found',
  UNAVAILABLE: 'Unavailable',
  DEADLINE_EXCEEDED: 'Timed out',
};

export function describeDetail(detail: Detail | undefined): RowDetail {
  if (detail === undefined) return { state: 'not-requested' };
  if (detail.state === 'unavailable')
    return { state: 'unavailable', code: detail.code };
  const { startTime, closeTime } = detail.description;
  if (closeTime === undefined || startTime === undefined)
    return { state: 'observed', text: 'Open, no close time yet' };
  const took =
    approximateMilliseconds(closeTime) - approximateMilliseconds(startTime);
  return { state: 'observed', text: `Closed after ${durationText(took)}` };
}

export type DetailCounts = {
  observed: number;
  forbidden: number;
  missing: number;
  other: number;
  skipped: number;
};

export function countDetails(details: readonly RowDetail[]): DetailCounts {
  const counts: DetailCounts = {
    observed: 0,
    forbidden: 0,
    missing: 0,
    other: 0,
    skipped: 0,
  };
  for (const detail of details) {
    if (detail.state === 'observed') counts.observed += 1;
    else if (detail.state === 'not-requested') counts.skipped += 1;
    else if (detail.code === 'FORBIDDEN') counts.forbidden += 1;
    else if (detail.code === 'NOT_FOUND') counts.missing += 1;
    else counts.other += 1;
  }
  return counts;
}

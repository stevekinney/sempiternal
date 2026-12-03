// What `schedule.matching-times` would return for the three example schedules over a window, so a backfill
// review can name its estimate and the first and last time it covers. Times are UTC; this is an example,
// computed from each schedule's calendar, never read from a server.
export const overlapPolicies = [
  { value: 'Skip', label: 'Skip', note: 'A time is dropped while an earlier run is still open.' },
  { value: 'Buffer one', label: 'Buffer one', note: 'One time waits for the open run to finish; the rest are dropped.' },
  { value: 'Buffer all', label: 'Buffer all', note: 'Every time waits its turn, one run at a time.' },
  { value: 'Cancel other', label: 'Cancel other', note: 'Asks the open run to cancel, then starts the new one.' },
  { value: 'Terminate other', label: 'Terminate other', note: 'Terminates the open run, then starts the new one.' },
  { value: 'Allow all', label: 'Allow all', note: 'Starts every time at once, whatever is open.' },
];

const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (value: number) => String(value).padStart(2, '0');
/** `Nov 19, 02:00 UTC`, from a UTC millisecond time. */
export function utcStamp(milliseconds: number, zone = true): string {
  const date = new Date(milliseconds);
  return `${month[date.getUTCMonth()]} ${date.getUTCDate()}, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}${zone ? ' UTC' : ''}`;
}
/** A `datetime` field's value, `2026-11-18T00:00`, read as UTC. */
export const fromField = (value: string | undefined) => (value ? Date.parse(`${value.length === 16 ? value : value.slice(0, 16)}:00Z`) : NaN);

export function matchingTimes(id: string, start: number, end: number): number[] {
  const out: number[] = [];
  if (!(end >= start)) return out;
  const day = 86_400_000;
  if (id === 'hourly-digest') {
    for (let at = Math.ceil((start - 15 * 60_000) / 3_600_000) * 3_600_000 + 15 * 60_000; at <= end; at += 3_600_000) out.push(at);
  } else if (id === 'nightly-reconcile') {
    for (let at = Math.ceil((start - 2 * 3_600_000) / day) * day + 2 * 3_600_000; at <= end; at += day) out.push(at);
  } else {
    for (let year = new Date(start).getUTCFullYear(); year <= new Date(end).getUTCFullYear(); year += 1) {
      for (const quarter of [0, 3, 6, 9]) {
        const at = Date.UTC(year, quarter, 1, 9, 0);
        if (at >= start && at <= end) out.push(at);
      }
    }
  }
  return out;
}

/** A window each schedule starts the backfill form with, so the estimate is never empty. */
export const defaultWindow: Record<string, { start: string; end: string }> = {
  'nightly-reconcile': { start: '2026-11-13T00:00', end: '2026-11-19T00:00' },
  'hourly-digest': { start: '2026-11-20T00:00', end: '2026-11-20T12:00' },
  'quarterly-audit': { start: '2025-12-31T00:00', end: '2026-10-02T00:00' },
};

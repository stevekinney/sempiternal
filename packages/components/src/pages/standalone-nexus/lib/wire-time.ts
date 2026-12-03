// Reading the times and durations Temporal reports, and showing them the way every page does:
// local, 12-hour, with no time-zone suffix. Each read tolerates a field that is missing, partial
// or of another type, because the gateway returns most of what Temporal said as an untyped record.
import { localTime } from '../../../lib/time.js';

export type Record_ = Record<string, unknown>;
export const asRecord = (value: unknown): Record_ | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : undefined;

/** A protobuf timestamp or duration, `{ seconds, nanos }`, in milliseconds; `undefined` when absent. */
export function wireMilliseconds(value: unknown): number | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const seconds = record.seconds === undefined ? 0 : Number(record.seconds);
  const nanos = typeof record.nanos === 'number' ? record.nanos : 0;
  return Number.isFinite(seconds)
    ? seconds * 1000 + nanos / 1_000_000
    : undefined;
}

/** A timestamp; the epoch is how an unset one reads, so it counts as absent. */
export function wireTimestamp(value: unknown): number | undefined {
  const milliseconds = wireMilliseconds(value);
  return milliseconds === undefined || milliseconds === 0
    ? undefined
    : milliseconds;
}

const trim = (value: number) => String(Math.round(value * 10) / 10);

/** `1.4 s`, `10 min`, `1 min 30 s`, `2 h 5 min`: the two largest units that are not zero. */
export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${trim(seconds)} s`;
  const whole = Math.round(seconds);
  const units: [number, string][] = [
    [Math.floor(whole / 86_400), 'd'],
    [Math.floor((whole % 86_400) / 3600), 'h'],
    [Math.floor((whole % 3600) / 60), 'min'],
    [whole % 60, 's'],
  ];
  return units
    .filter(([amount]) => amount > 0)
    .slice(0, 2)
    .map(([amount, unit]) => `${amount} ${unit}`)
    .join(' ');
}

const sameDay = (first: Date, second: Date) =>
  first.getFullYear() === second.getFullYear() &&
  first.getMonth() === second.getMonth() &&
  first.getDate() === second.getDate();

function dayLabel(date: Date, now: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** `9:34 PM` today, `Nov 29, 9:34 PM` another day this year, with the year in any other year. */
export function clockOrDate(milliseconds: number, now = Date.now()): string {
  const date = new Date(milliseconds);
  const today = new Date(now);
  return sameDay(date, today)
    ? localTime(milliseconds)
    : `${dayLabel(date, today)}, ${localTime(milliseconds)}`;
}

/** `Today at 9:31 PM`, or `Nov 19 at 9:31 PM` on another day. */
export function dayAndTime(milliseconds: number, now = Date.now()): string {
  const date = new Date(milliseconds);
  const today = new Date(now);
  return sameDay(date, today)
    ? `Today at ${localTime(milliseconds)}`
    : `${dayLabel(date, today)} at ${localTime(milliseconds)}`;
}

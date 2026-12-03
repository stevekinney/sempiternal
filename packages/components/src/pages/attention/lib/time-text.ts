/** A Temporal time as the gateway sends it: seconds as a decimal string and the nanoseconds within. */
export type PreciseTime = { seconds: string; nanos: number };

/** The milliseconds since the epoch a precise time stands for. */
export function preciseTimeMilliseconds(time: PreciseTime): number {
  return Number(time.seconds) * 1000 + Math.floor(time.nanos / 1_000_000);
}

/**
 * How long ago something happened, in the words a row's right edge has room for: `Just now`,
 * `2 min`, `3 hr`, `4 days`. A time in the future reads as `Just now`, because a clock that runs
 * slightly behind the server is not a reason to print a negative age.
 */
export function ageText(elapsedMilliseconds: number): string {
  const minutes = Math.floor(Math.max(0, elapsedMilliseconds) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hr`;
  return `${Math.floor(hours / 24)} days`;
}

/** The longest span a view's window is named in, as the prototype words it: `the last day`, `the last 7 days`. */
export function windowText(seconds: number | undefined): string {
  if (seconds === undefined || seconds === 0) return 'no window';
  if (seconds % 86_400 === 0) {
    const days = seconds / 86_400;
    return days === 1 ? 'the last day' : `the last ${days} days`;
  }
  if (seconds === 3600) return 'the last hour';
  return `the last ${seconds} seconds`;
}

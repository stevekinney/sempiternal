/** A UTC wall-clock time such as `21:42:10 UTC`, or `21:42 UTC` without seconds. */
export function utcTime(milliseconds: number, seconds = true): string {
  const clock = new Date(milliseconds).toISOString();
  return `${clock.slice(11, seconds ? 19 : 16)} UTC`;
}

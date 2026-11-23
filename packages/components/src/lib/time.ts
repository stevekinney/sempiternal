/** A UTC wall-clock time such as `9:42:10 PM`, or `9:42 PM` without seconds. */
export function utcTime(milliseconds: number, seconds = true): string {
  return new Date(milliseconds).toLocaleTimeString('en-US', {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  });
}

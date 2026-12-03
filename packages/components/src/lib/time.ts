/**
 * A local 12-hour clock time such as `9:45 PM`, or `9:45:10 PM` with seconds. It reads in the
 * viewer's own time zone and never carries a zone suffix. The locale is fixed so the 12-hour form
 * does not depend on the browser's language, and the narrow no-break space ICU puts before the
 * meridiem is replaced by an ordinary space.
 */
export function localTime(milliseconds: number, seconds = false): string {
  return new Date(milliseconds)
    .toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      ...(seconds ? { second: '2-digit' } : {}),
      hour12: true,
    })
    .replace(/[  ]/g, ' ');
}

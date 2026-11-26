/** A run id as the page shows it: an ellipsis and the last six characters, which are what tell runs apart. */
export const shortRun = (runId: string) => `…${runId.slice(-6)}`;

/** Appends search parameters to an href the host built, whether or not it already has a query. */
export function withQuery(
  href: string,
  parameters: Record<string, string>,
): string {
  const query = Object.entries(parameters)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return `${href}${href.includes('?') ? '&' : '?'}${query}`;
}

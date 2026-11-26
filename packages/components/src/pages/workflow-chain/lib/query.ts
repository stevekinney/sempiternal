/** A Visibility string literal: single-quoted, with a backslash or quote escaped by a backslash. */
export function quoteVisibilityString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** The Visibility query that lists every run of a workflow id. */
export const workflowIdQuery = (workflowId: string) =>
  `WorkflowId = ${quoteVisibilityString(workflowId)}`;

/** The Visibility query that lists every workflow of a type. */
export const workflowTypeQuery = (workflowType: string) =>
  `WorkflowType = ${quoteVisibilityString(workflowType)}`;

/** Appends search parameters to an href the host built, whether or not it already has a query. */
export function withSearch(
  href: string,
  parameters: Record<string, string>,
): string {
  const query = Object.entries(parameters)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return `${href}${href.includes('?') ? '&' : '?'}${query}`;
}

/**
 * The selected workflow ids as they travel from Executions to the batches route. Each id is one
 * repeated search parameter, so an id holding `/`, `%`, `&`, `=` or non-ASCII characters is
 * percent-encoded by the platform and comes back exactly as it went in. A batch covers at most
 * `maximumBatchSelection` workflows, so a longer selection is cut there, in selection order.
 */
export const batchSelectionParameter = 'workflowId';
export const maximumBatchSelection = 100;

/** The distinct ids in first-seen order, cut at the batch limit. */
export function boundedBatchSelection(ids: readonly string[]): string[] {
  return [...new Set(ids)].slice(0, maximumBatchSelection);
}

/** True when the selection is longer than a batch can take, so the link carries only the first ones. */
export function exceedsBatchLimit(ids: readonly string[]): boolean {
  return new Set(ids).size > maximumBatchSelection;
}

/** The query string (without `?`) that carries the selection. */
export function encodeBatchSelection(ids: readonly string[]): string {
  const parameters = new URLSearchParams();
  for (const id of boundedBatchSelection(ids))
    parameters.append(batchSelectionParameter, id);
  return parameters.toString();
}

/** Reads the selection back from a query string or a `URLSearchParams`, with the same bound. */
export function decodeBatchSelection(
  search: string | Pick<URLSearchParams, 'getAll'>,
): string[] {
  const parameters =
    typeof search === 'string'
      ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
      : search;
  return boundedBatchSelection(
    parameters.getAll(batchSelectionParameter).filter((id) => id !== ''),
  );
}

/** `href` with the selection appended, or `href` unchanged when nothing is selected. */
export function batchSelectionHref(
  href: string,
  ids: readonly string[],
): string {
  const query = encodeBatchSelection(ids);
  if (query === '') return href;
  return `${href}${href.includes('?') ? '&' : '?'}${query}`;
}

/**
 * The rows a table shows while one row is under review. An applied plan changes the list: the row
 * it acted on can leave it, and the review (with its "Temporal no longer lists it" result) lives
 * under that row. A review that moved to another place in the page when its row left would be
 * mounted again and would prepare a second plan for a thing that is gone. So the row under review
 * stays where it was, as it was when reviewed, until the review is closed.
 */
export function withReviewedRow<Row extends { id: string }>(
  rows: Row[],
  reviewed: Row | undefined,
): (Row & { ghost?: boolean })[] {
  if (reviewed === undefined || rows.some((row) => row.id === reviewed.id))
    return rows;
  // The row says it is no longer listed, so a stale row is never read as a live one.
  return [...rows, { ...reviewed, ghost: true }];
}

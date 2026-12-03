// The event log's columns, in one place so the log and its loading placeholder are the same table.
// Type takes the width of the longest event type, so the Summary column ends in the ellipsis
// instead. Where the page is too narrow for both, the Kind column goes: the type already says it.
export const compactBelow = 1279;
const columns = [
  { key: 'event', label: 'Event', width: 72 },
  { key: 'family', label: 'Kind', width: 104 },
  { key: 'type', label: 'Type', width: 400 },
  { key: 'time', label: 'Time (s)', width: 100 },
  { key: 'summary', label: 'Summary', width: undefined as number | undefined },
];
export const historyColumns = (compact: boolean) =>
  columns
    .filter((column) => !compact || column.key !== 'family')
    .map((column) =>
      compact && column.key === 'type' ? { ...column, width: 340 } : column,
    );

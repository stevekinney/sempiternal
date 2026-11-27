// What the page knows about saved views beyond what the gateway returns. `view.list` answers with
// names only, so which views are built in comes from this list, and the host's own refusal
// (`CONFLICT`, "Built-in views are read-only.") is what actually protects them.

/** The pattern the gateway accepts for a view name. A name that does not match is never sent. */
export const viewNamePattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const viewNameProblem =
  'Use lowercase letters, digits and dashes, starting with a letter or digit, up to 64 long';

/** A view's name is a slug for files and links; people read a title made from it: `recent-failures` is "Recent failures". */
export const viewTitle = (name: string) =>
  name === ''
    ? ''
    : `${name.charAt(0).toUpperCase()}${name.slice(1).replace(/-/g, ' ')}`;

/** The two views every host ships, read-only. */
export const builtInViewNames: readonly string[] = [
  'recent-failures',
  'task-issues',
];
export const isBuiltInView = (name: string) => builtInViewNames.includes(name);

/** A view bundle holds at most this many views and this many bytes. */
export const maximumPortableViews = 100;
export const maximumBundleBytes = 512 * 1024;

export const windowChoices = [
  { value: '', label: 'No window' },
  { value: '3600', label: 'The last hour' },
  { value: '86400', label: 'The last day' },
  { value: '604800', label: 'The last 7 days' },
];

/** A view's window in words: "no window", "the last hour", "the last 7 days". */
export function windowText(seconds: number | undefined): string {
  if (seconds === undefined || seconds <= 0) return 'no window';
  if (seconds === 3600) return 'the last hour';
  if (seconds % 86_400 === 0)
    return seconds === 86_400
      ? 'the last day'
      : `the last ${seconds / 86_400} days`;
  return `the last ${seconds} seconds`;
}

/** A byte count in KiB with one decimal, the way the export size is stated. */
export const kibibytes = (bytes: number) => (bytes / 1024).toFixed(1);

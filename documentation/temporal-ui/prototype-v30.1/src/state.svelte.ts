// Prototype-only choices that several pages share.
export type VersionOverride = { type: 'none' } | { type: 'auto-upgrade' } | { type: 'pinned'; buildId: string } | { type: 'one-time'; buildId: string };
/** How the run is: open with a worker polling, open with none, or closed. It is one fact about the run, so every run tab shows the run in it. */
export type RunScenario = 'open-polling' | 'open-no-worker' | 'closed';
/** The state the prototype shows a page in. Every page offers it, so a loading or empty example is one control away. */
export type ExampleState = 'loaded' | 'loading' | 'empty';
export const prototype = $state({
  example: 'loaded' as ExampleState,
  scenario: 'open-polling' as RunScenario,
  /** Whether the run was paused when the page was read. It is one fact about the run, so the header's status shows it on every tab. */
  paused: false,
  /** The action open on the run's Actions tab. */
  action: 'reset' as 'reset' | 'version' | 'cancel' | 'terminate' | 'delete' | 'pause' | 'export',
  runId: 'activity-shapes',
  asOfMs: 4000 as number | null,
  /** The Executions query, so other pages can link to a filtered list. */
  executionsQuery: "ExecutionStatus = 'Failed'",
  /** The example run's versioning: the build it is on and any override set on it. */
  version: { buildId: '2026.11.13', behavior: 'Pinned' as 'Pinned' | 'Auto-upgrade', override: { type: 'none' } as VersionOverride, overrideBy: '' },
});

/** The current page's hash parameters, such as the run, event, or schedule it shows. */
export const deepLink = $state({ parameters: {} as Record<string, string> });

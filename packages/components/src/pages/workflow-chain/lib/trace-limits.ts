// The limits a person can read the trace with. `workflow.trace` takes `maxRuns` (1 to 32, 8 by
// default) and `maxEventsPerRun` (1 to 2000, 500 by default); these are the three the design draws.
export type TraceLimitChoice = 'default' | 'wide' | 'tight';

export const traceLimits: Record<
  TraceLimitChoice,
  { maxRuns: number; maxEventsPerRun: number; label: string }
> = {
  default: {
    maxRuns: 8,
    maxEventsPerRun: 500,
    label: 'The default: 8 runs, 500 events each',
  },
  wide: { maxRuns: 32, maxEventsPerRun: 500, label: 'Wider: 32 runs' },
  tight: {
    maxRuns: 8,
    maxEventsPerRun: 10,
    label: 'Tighter: 10 events per run',
  },
};

export const traceLimitChoices = Object.keys(traceLimits) as TraceLimitChoice[];

/** A search parameter value is untrusted, so anything unknown reads as the default. */
export function traceLimitOf(value: string | null): TraceLimitChoice {
  return value !== null && Object.hasOwn(traceLimits, value)
    ? (value as TraceLimitChoice)
    : 'default';
}

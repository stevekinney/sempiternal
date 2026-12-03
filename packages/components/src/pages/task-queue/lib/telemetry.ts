// `task-queue.telemetry`: what a metrics source the host installs says about one exact queue and
// task type over a window of at most 60 seconds. It is not part of Temporal, and a measure the
// source did not give is never drawn as zero.
import type { OperationError } from 'temporal-web';
import type { TelemetryObservation } from '../operations.js';
import { clock, rateText } from './queue-facts.js';
import { codeText } from './diagnosis.js';

export type Metrics = Extract<
  TelemetryObservation,
  { state: 'reported' }
>['data'];

export const longestWindowSeconds = 60;
export const windowOptions = [
  { value: '10', label: 'Last 10 seconds' },
  { value: '30', label: 'Last 30 seconds' },
  { value: '60', label: 'Last 60 seconds, the longest' },
] as const;

/** The window ending at `to`, never longer than 60 seconds, whatever was asked for. */
export function telemetryWindow(
  to: number,
  seconds: number,
): { from: number; to: number } {
  const length = Math.min(
    longestWindowSeconds,
    Math.max(1, Math.round(seconds)),
  );
  return { from: Math.max(0, to - length * 1000), to };
}

export const windowWords = (period: { from: number; to: number }) =>
  `${clock(period.from)} to ${clock(period.to)}`;

export type Verdict = {
  text: string;
  tone: 'success' | 'warning' | 'neutral';
};
export const missing = 'Not reported by this source';

export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;
export const milliseconds = (value: number) =>
  value >= 1000
    ? `${(value / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} s`
    : `${rateText(value)} ms`;

function against(
  value: number | undefined,
  limit: number | undefined,
  above: boolean,
): Verdict {
  if (limit === undefined)
    return { text: 'The host set no limit', tone: 'neutral' };
  if (value === undefined)
    return { text: 'Cannot compare, no value', tone: 'neutral' };
  const over = above ? value > limit : value >= limit;
  return over
    ? {
        text: above ? 'Above the limit' : 'At or above the limit',
        tone: 'warning',
      }
    : { text: 'Below the limit', tone: 'success' };
}

/** One row for each measure the contract names, each with the host's limit and a verdict against it. */
export function telemetryRows(metrics: Metrics) {
  const { limits } = metrics;
  const notCompared: Verdict = { text: 'Not compared', tone: 'neutral' };
  const slots: Verdict =
    metrics.availableSlots === undefined || metrics.usedSlots === undefined
      ? { text: 'Cannot tell, one count is missing', tone: 'neutral' }
      : metrics.availableSlots === 0 && metrics.usedSlots > 0
        ? { text: 'Every slot is in use', tone: 'warning' }
        : { text: 'Slots are free', tone: 'success' };
  return [
    {
      id: 'sts',
      measure: 'Schedule-to-start latency, 95th percentile',
      value:
        metrics.scheduleToStartP95Ms === undefined
          ? missing
          : milliseconds(metrics.scheduleToStartP95Ms),
      limit: 'No limit for this measure',
      verdict: notCompared,
    },
    {
      id: 'slots',
      measure: 'Execution slots',
      value:
        metrics.usedSlots === undefined && metrics.availableSlots === undefined
          ? missing
          : `${metrics.usedSlots ?? 'used not reported'} used, ${metrics.availableSlots ?? 'available not reported'} available`,
      limit: 'No limit for this measure',
      verdict: slots,
    },
    {
      id: 'cpu',
      measure: 'Worker CPU',
      value:
        metrics.cpuUtilization === undefined
          ? missing
          : percent(metrics.cpuUtilization),
      limit:
        limits?.cpuUtilization === undefined
          ? 'Not set'
          : percent(limits.cpuUtilization),
      verdict: against(metrics.cpuUtilization, limits?.cpuUtilization, false),
    },
    {
      id: 'memory',
      measure: 'Worker memory',
      value:
        metrics.memoryUtilization === undefined
          ? missing
          : percent(metrics.memoryUtilization),
      limit:
        limits?.memoryUtilization === undefined
          ? 'Not set'
          : percent(limits.memoryUtilization),
      verdict: against(
        metrics.memoryUtilization,
        limits?.memoryUtilization,
        false,
      ),
    },
    {
      id: 'activity',
      measure: 'Activity execution time, 95th percentile',
      value:
        metrics.activityExecutionP95Ms === undefined
          ? missing
          : milliseconds(metrics.activityExecutionP95Ms),
      limit: 'No limit for this measure',
      verdict: notCompared,
    },
    {
      id: 'downstream',
      measure: 'Downstream latency, 95th percentile',
      value:
        metrics.downstreamLatencyP95Ms === undefined
          ? missing
          : milliseconds(metrics.downstreamLatencyP95Ms),
      limit:
        limits?.downstreamLatencyP95Ms === undefined
          ? 'Not set'
          : milliseconds(limits.downstreamLatencyP95Ms),
      verdict: against(
        metrics.downstreamLatencyP95Ms,
        limits?.downstreamLatencyP95Ms,
        true,
      ),
    },
  ];
}

/** `Unavailable: FORBIDDEN, this connection is not allowed to read it`. */
export const unavailableText = (code: string) =>
  `Unavailable: ${code}, ${(codeText[code] ?? 'the read failed').replace(/^./, (letter) => letter.toLowerCase())}`;

/** What a telemetry read ended as, whether the gateway answered with an observation or with a failure. */
export type TelemetryOutcome =
  | { kind: 'reported'; metrics: Metrics }
  | { kind: 'unreported' }
  | { kind: 'unavailable'; code: string }
  | { kind: 'failed'; error: OperationError };

export function outcomeOf(observation: TelemetryObservation): TelemetryOutcome {
  if (observation.state === 'reported')
    return { kind: 'reported', metrics: observation.data };
  return observation.state === 'unreported'
    ? { kind: 'unreported' }
    : { kind: 'unavailable', code: observation.code };
}

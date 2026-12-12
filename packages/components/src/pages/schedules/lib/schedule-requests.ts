// The exact `plan.prepare` request, and the input of the direct call, for each action on a
// schedule, and the words each review uses.

import type { OperationPlan } from 'sempiternal-web';
import { utcClock, utcStamp } from './schedule-facts.js';

export type ScheduleTarget = { namespace: string; scheduleId: string };
export type PatchKind = 'trigger' | 'pause' | 'resume';
export type ReviewKind = PatchKind | 'backfill' | 'delete';

/**
 * Pause and Resume must carry a note, and the design draws no field for one, so each says where it
 * came from. The note shows in the schedule's own state in Temporal.
 */
export const patchNotes = {
  pause: 'Paused from the Temporal UI',
  resume: 'Resumed from the Temporal UI',
} as const;

/** Temporal's overlap policy names, with the words and the one-line note the backfill form shows. */
export const overlapPolicies = [
  {
    value: 'skip',
    label: 'Skip',
    note: 'A time is dropped while an earlier run is still open.',
  },
  {
    value: 'buffer-one',
    label: 'Buffer one',
    note: 'One time waits for the open run to finish; the rest are dropped.',
  },
  {
    value: 'buffer-all',
    label: 'Buffer all',
    note: 'Every time waits its turn, one run at a time.',
  },
  {
    value: 'cancel-other',
    label: 'Cancel other',
    note: 'Asks the open run to cancel, then starts the new one.',
  },
  {
    value: 'terminate-other',
    label: 'Terminate other',
    note: 'Terminates the open run, then starts the new one.',
  },
  {
    value: 'allow-all',
    label: 'Allow all',
    note: 'Starts every time at once, whatever is open.',
  },
] as const;
export type OverlapName = (typeof overlapPolicies)[number]['value'];

const day = 86_400_000;
/** The longest backfill one plan can cover: three windows of at most 24 hours, as the gateway allows. */
export const maximumBackfill = 3 * day;

const preciseTime = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

/** The windows of at most 24 hours that cover a range, which is what `schedule.patch` takes. */
export function backfillWindows(
  start: number,
  end: number,
): {
  start: ReturnType<typeof preciseTime>;
  end: ReturnType<typeof preciseTime>;
}[] {
  const windows: { start: number; end: number }[] = [];
  for (let from = start; from < end; from += day)
    windows.push({ start: from, end: Math.min(from + day, end) });
  return windows.map((window) => ({
    start: preciseTime(window.start),
    end: preciseTime(window.end),
  }));
}

type Request = OperationPlan['request'];
type PatchRequest = Extract<Request, { operation: 'schedule.patch' }>;
type DeleteRequest = Extract<Request, { operation: 'schedule.delete' }>;

export function patchRequest(
  kind: PatchKind,
  target: ScheduleTarget,
  requestId: string,
): PatchRequest {
  return {
    operation: 'schedule.patch',
    input: {
      ...target,
      requestId,
      change:
        kind === 'trigger'
          ? { type: 'trigger' }
          : { type: kind, note: patchNotes[kind] },
    },
  };
}

export function backfillRequest(
  target: ScheduleTarget,
  requestId: string,
  window: { start: number; end: number },
  overlap: OverlapName,
): PatchRequest {
  return {
    operation: 'schedule.patch',
    input: {
      ...target,
      requestId,
      change: {
        type: 'backfill',
        windows: backfillWindows(window.start, window.end).map((part) => ({
          ...part,
          overlap,
        })),
      },
    },
  };
}

export const deleteRequest = (target: ScheduleTarget): DeleteRequest => ({
  operation: 'schedule.delete',
  input: target,
});

export type ReviewCopy = {
  title: string;
  action: string;
  operation: string;
  effects: string[];
  observed: { label: string; detail: string };
};

/** What each review says the action does, and what Temporal will show once it has acted. */
export function reviewCopy(
  kind: ReviewKind,
  options: { paused: boolean; overlap: string },
): ReviewCopy {
  switch (kind) {
    case 'trigger':
      return {
        title: 'Trigger',
        action: 'Trigger now',
        operation: 'schedule.patch',
        effects: [
          `Starts one run now, as if the schedule were due. Where a run is still open, ${options.overlap} applies.`,
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal lists a new run under Recent runs',
        },
      };
    case 'pause':
      return {
        title: 'Pause',
        action: 'Pause',
        operation: 'schedule.patch',
        effects: [
          'Stops new starts until it is resumed. Runs it already started keep going.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the schedule as Paused',
        },
      };
    case 'resume':
      return {
        title: 'Resume',
        action: 'Resume',
        operation: 'schedule.patch',
        effects: ['Starts running on its calendar again.'],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the schedule as no longer paused',
        },
      };
    case 'backfill':
      return {
        title: 'Backfill',
        action: 'Backfill',
        operation: 'schedule.patch',
        effects: [
          'Starts the runs the schedule would have started in the window, as if they were due now. Where a run is still open, the overlap policy applies.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal lists the runs as they start',
        },
      };
    case 'delete':
      return {
        title: 'Delete schedule',
        action: 'Delete schedule',
        operation: 'schedule.delete',
        effects: [
          'Cannot be undone. Temporal no longer lists the schedule, and its definition is gone.',
          options.paused
            ? 'It is paused, so nothing would have started. Runs it already started keep going.'
            : 'Stops all future starts. Runs it already started keep going.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal no longer finds the schedule',
        },
      };
  }
}

/** The Prepared line of every review on these pages: a 24-hour clock with the zone, said once. */
export const preparedText = (plan: OperationPlan) =>
  `${utcClock(plan.preparedAt)}, expires ${utcClock(plan.expiresAt)} UTC`;

/** A window as the review words it: `Nov 13, 00:00 to Nov 18, 02:00 UTC`. */
export const windowText = (start: number, end: number) =>
  `${utcStamp(start, false)} to ${utcStamp(end)}`;

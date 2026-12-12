import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import { matchingTimes } from '../operations.js';
import { millisecondsOf } from './schedule-facts.js';

const day = 86_400_000;
const preciseTime = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

/**
 * The next times a schedule would start, from `schedule.matching-times`. A schedule that starts
 * every hour has three times in a day and one that starts every quarter has none for months, so the
 * window widens (two days, then 45, then 400) until three times are found or the last is read.
 */
export async function readNextTimes(options: {
  transport: OperationTransport;
  namespace: string;
  scheduleId: string;
  from: number;
  count: number;
  signal: AbortSignal;
}): Promise<number[]> {
  let times: number[] = [];
  for (const window of [2 * day, 45 * day, 400 * day]) {
    const reading = await options.transport.execute(
      matchingTimes,
      {
        namespace: options.namespace,
        scheduleId: options.scheduleId,
        start: preciseTime(options.from),
        end: preciseTime(options.from + window),
      },
      { signal: options.signal },
    );
    times = reading.times.flatMap((time) => {
      const value = millisecondsOf(time);
      return value === undefined ? [] : [value];
    });
    if (times.length >= options.count) break;
  }
  return times.slice(0, options.count);
}

export const operationErrorOf = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: 'schedule.matching-times',
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

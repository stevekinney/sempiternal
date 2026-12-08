import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Offer } from './plan.ts';

export type Milestone = {
  name: string;
  latencyMs: number;
  limitMs: number;
};

export type Sample = Offer & {
  dispatchAtMs: number | null;
  settledAtMs: number;
  admitted: boolean;
  milestones: Milestone[];
  outcome: 'passed' | 'deadline' | 'failed' | 'cancelled';
  error?: string;
};

export type OfferContext = {
  offer: Offer;
  signal: AbortSignal;
  offeredAtMs: number;
  admit(): void;
  milestone(
    name: string,
    completedAtMs: number,
    limitMs: number,
    startedAtMs?: number,
  ): void;
};

export function seededBytes(seed: number, key: string, size: number) {
  const bytes = Buffer.alloc(size);
  for (let offset = 0; offset < size; offset += 32) {
    createHash('sha256')
      .update(JSON.stringify([seed, key, offset]))
      .digest()
      .copy(bytes, offset);
  }
  return bytes;
}

export async function runOffers(
  offers: Offer[],
  execute: (context: OfferContext) => Promise<void>,
  options: {
    origin?: number;
    signal?: AbortSignal;
    now?: () => number;
    wait?: (ms: number) => Promise<unknown>;
  } = {},
): Promise<Sample[]> {
  const now = options.now ?? Date.now;
  const wait =
    options.wait ??
    ((ms: number) => sleep(ms, undefined, { signal: options.signal }));
  const origin = options.origin ?? now();
  const pending: Promise<Sample>[] = [];

  async function dispatch(offer: Offer): Promise<Sample> {
    const offeredAtMs = origin + offer.atMs;
    let dispatchAtMs: number | null = null;
    const timeout = offeredAtMs + offer.deadlineMs - now();
    const deadline = AbortSignal.timeout(Math.max(0, timeout));
    const signal = options.signal
      ? AbortSignal.any([deadline, options.signal])
      : deadline;
    const milestones: Milestone[] = [];
    let admitted = false;
    let outcome: Sample['outcome'] = 'passed';
    let error: string | undefined;

    try {
      if (timeout <= 0) throw new Error('Offer expired before dispatch');
      signal.throwIfAborted();
      dispatchAtMs = now() - origin;
      await execute({
        offer,
        signal,
        offeredAtMs,
        admit: () => {
          admitted = true;
        },
        milestone(name, completedAtMs, limitMs, startedAtMs = offeredAtMs) {
          milestones.push({
            name,
            latencyMs: completedAtMs - startedAtMs,
            limitMs,
          });
        },
      });
      if (!admitted || milestones.length === 0) {
        throw new Error('Missing admission or completion evidence');
      }
      if (
        milestones.some(
          ({ latencyMs, limitMs }) => latencyMs < 0 || latencyMs > limitMs,
        )
      ) {
        outcome = 'deadline';
      }
    } catch (cause) {
      outcome = 'failed';
      error = cause instanceof Error ? cause.message : String(cause);
    }

    const settledAtMs = now() - origin;
    if (options.signal?.aborted && outcome !== 'passed') {
      outcome = 'cancelled';
    } else if (
      deadline.aborted ||
      settledAtMs > offer.atMs + offer.deadlineMs ||
      timeout <= 0
    ) {
      outcome = 'deadline';
    }
    return {
      ...offer,
      dispatchAtMs,
      settledAtMs,
      admitted,
      milestones,
      outcome,
      error,
    };
  }

  for (const offer of offers) {
    const delay = origin + offer.atMs - now();
    if (delay > 0 && !options.signal?.aborted) {
      try {
        await wait(delay);
      } catch (error) {
        if (!options.signal?.aborted) throw error;
      }
    }
    pending.push(dispatch(offer));
  }
  return Promise.all(pending);
}

function percentiles(values: number[]) {
  const sorted = values.toSorted((left, right) => left - right);
  const nearest = (p: number) =>
    sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  return {
    count: sorted.length,
    p50: nearest(0.5),
    p95: nearest(0.95),
    p99: nearest(0.99),
  };
}

export function summarize(samples: Sample[]) {
  const measured = samples.filter((sample) => sample.measured);
  const cohorts = Object.groupBy(measured, (sample) => sample.cohort);
  return Object.fromEntries(
    Object.entries(cohorts).map(([cohort, members = []]) => {
      const milestones = Object.groupBy(
        members.flatMap((sample) => sample.milestones),
        (milestone) => milestone.name,
      );
      return [
        cohort,
        {
          scheduled: members.length,
          admitted: members.filter((sample) => sample.admitted).length,
          rejected: members.filter((sample) => !sample.admitted).length,
          passed: members.filter((sample) => sample.outcome === 'passed')
            .length,
          failed: members.filter((sample) => sample.outcome === 'failed')
            .length,
          deadlineMisses: members.filter(
            (sample) => sample.outcome === 'deadline',
          ).length,
          cancelled: members.filter((sample) => sample.outcome === 'cancelled')
            .length,
          generatorLagMs: percentiles(
            members.flatMap((sample) =>
              sample.dispatchAtMs === null
                ? []
                : [sample.dispatchAtMs - sample.atMs],
            ),
          ),
          latencyMs: Object.fromEntries(
            Object.entries(milestones).map(([name, values = []]) => [
              name,
              percentiles(values.map((value) => value.latencyMs)),
            ]),
          ),
        },
      ];
    }),
  );
}

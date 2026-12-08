import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phaseBoundaries, planOffers, workloads } from './plan.ts';
import { runOffers, seededBytes, summarize } from './runner.ts';

test('all ten workload schedules keep every planned offer and cohort', () => {
  const expected = [600, 120, 30, 120, 60, 120, 120, 800, 720, 120];
  assert.deepEqual(
    workloads.map(
      (workload) =>
        planOffers(workload, false).filter((offer) => offer.measured).length,
    ),
    expected,
  );
  const burst = planOffers('burst', false);
  assert.deepEqual(phaseBoundaries(burst), [0, 30_000, 40_000, 69_800]);
  assert.equal(burst.find((offer) => offer.cohort === 'burst')?.atMs, 30_000);
  assert.equal(
    burst.findLast((offer) => offer.cohort === 'burst')?.atMs,
    39_980,
  );
});

test('seeded bytes are independent of execution order', () => {
  const first = seededBytes(28, 'before:0', 128);
  assert.equal(first.length, 128);
  assert.notDeepEqual(first, seededBytes(28, 'before:1', 128));
  assert.deepEqual(first, seededBytes(28, 'before:0', 128));
});

test('a slow offer cannot shift later dispatches or hide missed deadlines', async () => {
  let now = 0;
  let resolveFirst!: () => void;
  const first = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });
  const offers = planOffers('short-workflow', true);
  const result = await runOffers(
    offers,
    async (sample) => {
      sample.admit();
      if (sample.offer.index === 0) {
        await first;
        sample.milestone('result', 5_001, 5_000);
      } else {
        resolveFirst();
        sample.milestone('result', now, 5_000);
      }
    },
    {
      now: () => now,
      wait: async (delay) => {
        now += delay;
      },
    },
  );
  assert.deepEqual(
    result.map((sample) => sample.dispatchAtMs),
    [0, 100],
  );
  assert.deepEqual(
    result.map((sample) => sample.outcome),
    ['deadline', 'passed'],
  );
  assert.equal(summarize(result).steady?.deadlineMisses, 1);
});

test('rejections retain scheduled offers as failed evidence', async () => {
  const samples = await runOffers(planOffers('agent-loop', true), async () => {
    throw new Error('service rejected offer');
  });
  assert.equal(samples[0]?.admitted, false);
  assert.equal(samples[0]?.error, 'service rejected offer');
  assert.equal(summarize(samples).steady?.rejected, 1);
});

test('interruption records offers without dispatching work after cancellation', async () => {
  const controller = new AbortController();
  const samples = await runOffers(
    planOffers('short-workflow', true),
    async (sample) => {
      sample.admit();
      sample.milestone('result', Date.now(), 5_000);
      controller.abort(new Error('interrupted'));
    },
    { signal: controller.signal },
  );
  assert.equal(samples.length, 2);
  assert.equal(samples[0]?.admitted, true);
  assert.equal(samples[1]?.admitted, false);
  assert.equal(samples[1]?.error, 'interrupted');
  assert.equal(summarize(samples).steady?.cancelled, 1);
});

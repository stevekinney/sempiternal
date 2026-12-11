import { describe, expect, test } from 'vitest';
import {
  TemporalOperationError,
  type OperationTransport,
} from 'sempiternal-web';
import { createResultPoll } from '../../../src/pages/standalone-activity/resources/result-poll.svelte.js';

const runId = '0b1c5f3e-8a52-4c1e-9d7a-5f4a1b7c2e90';
const target = { namespace: 'payments', activityId: 'resize-image-42', runId };
const pendingAnswer = { state: 'pending' as const, runId };
const completedAnswer = {
  state: 'completed' as const,
  runId,
  outcome: { type: 'success' as const, payloads: [] },
};

function transportOf(
  answers: (read: number) => unknown,
  calls: unknown[] = [],
) {
  let reads = 0;
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'key' },
    async execute(
      _operation: unknown,
      input: unknown,
      options?: { signal?: AbortSignal },
    ) {
      calls.push(input);
      reads += 1;
      const answer = answers(reads);
      if (answer instanceof Error) throw answer;
      if (options?.signal?.aborted) throw new Error('aborted');
      return answer;
    },
  };
  return transport as unknown as OperationTransport;
}
const settled = async (condition: () => boolean) => {
  for (let tries = 0; tries < 200 && !condition(); tries += 1)
    await new Promise((resolve) => setTimeout(resolve, 5));
  expect(condition()).toBe(true);
};

describe('[standalone-activity] result poll', () => {
  test('reads the result of exactly this run and stops when it completes', async () => {
    const calls: unknown[] = [];
    const poll = createResultPoll(5);
    let pendings = 0;
    poll.watch({
      transport: transportOf(
        (read) => (read < 3 ? pendingAnswer : completedAnswer),
        calls,
      ),
      ...target,
      onPending: () => (pendings += 1),
    });
    expect(poll.state.phase).toBe('waiting');
    await settled(() => poll.state.phase === 'completed');
    expect(calls).toEqual([target, target, target]);
    expect(pendings).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toHaveLength(3);
  });

  test('an answer of pending at once is read about once per gap, never in a tight loop', async () => {
    const calls: unknown[] = [];
    const poll = createResultPoll(40);
    const stop = poll.watch({
      transport: transportOf(() => pendingAnswer, calls),
      ...target,
    });
    await new Promise((resolve) => setTimeout(resolve, 130));
    stop();
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBeLessThanOrEqual(5);
  });

  test('stopping ends the watch and a read that was in flight changes nothing', async () => {
    const calls: unknown[] = [];
    const poll = createResultPoll(5);
    const stop = poll.watch({
      transport: transportOf(() => pendingAnswer, calls),
      ...target,
    });
    stop();
    await new Promise((resolve) => setTimeout(resolve, 40));
    const after = calls.length;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(calls).toHaveLength(after);
    expect(poll.state.phase).toBe('waiting');
  });

  test('a failed read ends the watch with the error and does not read again by itself', async () => {
    const calls: unknown[] = [];
    const poll = createResultPoll(5);
    poll.watch({
      transport: transportOf(
        () =>
          new TemporalOperationError({
            code: 'UNAVAILABLE',
            operationId: 'standalone-activity.result',
            message: 'down',
            retry: 'safe-to-retry',
            outcome: 'not-dispatched',
          }),
        calls,
      ),
      ...target,
    });
    await settled(() => poll.state.phase === 'failed');
    expect(poll.state).toMatchObject({
      phase: 'failed',
      error: { code: 'UNAVAILABLE' },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toHaveLength(1);
  });
});

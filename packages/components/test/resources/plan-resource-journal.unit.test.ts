import { beforeEach, expect, test } from 'vitest';
import { TemporalOperationError } from 'sempiternal-web';
import { createPlanResource } from '../../src/resources/plan-resource.svelte.js';
import { tabCommandHistory } from '../../src/resources/tab-command-history.svelte.js';
import type { PlanDriver } from '../../src/resources/plan-driver.js';

type Plan = { digest: string };

const driver = (apply: () => Promise<unknown>): PlanDriver<Plan> => ({
  prepare: async () => ({ digest: 'd' }),
  show: async (_transport, plan) => plan,
  apply,
  digest: (plan) => plan.digest,
  expiresAt: () => Number.MAX_SAFE_INTEGER,
  identity: () => ({
    operation: 'workflow.terminate',
    connectionId: 'local',
    namespace: 'default',
  }),
});

const transport = () => ({}) as never;

beforeEach(() => tabCommandHistory.clear());

test('an applied plan is recorded in the command journal with its outcome', async () => {
  const planning = createPlanResource<Plan>({
    transport,
    driver: () => driver(async () => 'done'),
  });
  await planning.prepare();
  await planning.apply();
  expect(tabCommandHistory.commands).toHaveLength(1);
  expect(tabCommandHistory.commands[0]).toMatchObject({
    operation: 'workflow.terminate',
    connectionId: 'local',
    namespace: 'default',
    status: 'success',
  });
});

test('an apply whose outcome is unknown is recorded as an error with that outcome', async () => {
  const planning = createPlanResource<Plan>({
    transport,
    driver: () =>
      driver(async () => {
        throw new TemporalOperationError({
          code: 'UNKNOWN_OUTCOME',
          operationId: 'plan.apply',
          message: 'unknown',
          retry: 'do-not-retry',
          outcome: 'unknown',
        });
      }),
  });
  await planning.prepare();
  await planning.apply();
  expect(planning.stage).toBe('unconfirmed');
  expect(tabCommandHistory.commands[0]).toMatchObject({
    status: 'error',
    error: { code: 'UNKNOWN_OUTCOME', outcome: 'unknown' },
  });
});

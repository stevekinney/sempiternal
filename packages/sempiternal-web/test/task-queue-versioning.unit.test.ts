import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taskQueueVersioningOperations } from '../src/operations/task-queue-versioning.js';
import { createTaskQueueVersioningOperations } from '../src/server/task-queue-versioning.js';
import { createOperationExecutor } from '../src/server/execute.js';

test('legacy versioning update requires exactly one native operation variant', () => {
  const input = taskQueueVersioningOperations.updateRules.input;
  assert.equal(
    input.safeParse({
      namespace: 'default',
      taskQueue: 'payments',
      conflictToken: 'dG9rZW4=',
      operation: { type: 'commit-build-id', buildId: 'v2' },
    }).success,
    true,
  );
  assert.equal(
    input.safeParse({
      namespace: 'default',
      taskQueue: 'payments',
      conflictToken: 'dG9rZW4=',
      operation: { type: 'unknown', buildId: 'v2' },
    }).success,
    false,
  );
});

test('legacy routing reads expose named reachability and typed rule shapes', () => {
  assert.equal(
    taskQueueVersioningOperations.compatibility.output.safeParse({
      majorVersionSets: [{ buildIds: ['v1', 'v2'], defaultBuildId: 'v2' }],
      observation: {},
    }).success,
    true,
  );
  assert.equal(
    taskQueueVersioningOperations.reachability.output.safeParse({
      buildIdReachability: [
        {
          buildId: 'v2',
          taskQueueReachability: [
            { taskQueue: 'payments', reachability: ['new-workflows'] },
          ],
        },
      ],
      observation: {},
    }).success,
    true,
  );
  assert.equal(
    taskQueueVersioningOperations.rules.output.safeParse({
      assignmentRules: [
        {
          rule: { targetBuildId: 'v2' },
          createTime: { seconds: '1', nanos: 0 },
        },
      ],
      compatibleRedirectRules: [],
      conflictToken: 'dG9rZW4=',
      observation: {},
    }).success,
    true,
  );
});

test('a present native ramp with an omitted scalar means zero percent', () => {
  const observed = taskQueueVersioningOperations.rules.output.parse({
    assignmentRules: [{ rule: { targetBuildId: 'v2', percentageRamp: {} } }],
    compatibleRedirectRules: [],
    conflictToken: 'dG9rZW4=',
    observation: {},
  });
  assert.equal(
    observed.assignmentRules[0]?.rule.percentageRamp?.rampPercentage,
    0,
  );
});

test('reachability translates server codes and keeps unrecognized codes in the raw observation', async () => {
  type LegacyConnection = Parameters<
    typeof createTaskQueueVersioningOperations
  >[0];
  const workflowService = {
    async getWorkerTaskReachability(request: { reachability?: number }) {
      assert.equal(request.reachability, 3);
      return {
        buildIdReachability: [
          {
            buildId: 'v2',
            taskQueueReachability: [
              { taskQueue: 'payments', reachability: [0, 3, 999] },
            ],
          },
        ],
      };
    },
  } as unknown as LegacyConnection['workflowService'];
  const passthrough = <Value>(_: unknown, call: () => Value) => call();
  const executor = createOperationExecutor(
    createTaskQueueVersioningOperations({
      workflowService,
      connection: { withAbortSignal: passthrough, withDeadline: passthrough },
    }),
  );
  const scope = { connectionId: 'fixture', authorizationKey: 'authorized' };
  const operation = taskQueueVersioningOperations.reachability;
  const result = await executor.execute(
    operation.descriptor.id,
    {
      namespace: 'default',
      buildIds: ['v2'],
      taskQueues: ['payments'],
      reachability: 'open-workflows',
    },
    scope,
    { scope, principal: 'operator', authorize: () => 'allowed' },
  );
  assert.equal(result.ok, true);
  const view = operation.output.parse(result.data);
  assert.deepEqual(
    view.buildIdReachability[0]?.taskQueueReachability[0]?.reachability,
    ['not-evaluated', 'open-workflows', 'unknown'],
  );
  assert.deepEqual(view.observation.buildIdReachability, [
    {
      buildId: 'v2',
      taskQueueReachability: [
        { taskQueue: 'payments', reachability: [0, 3, 999] },
      ],
    },
  ]);
});

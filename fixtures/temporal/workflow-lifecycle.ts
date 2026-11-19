import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import { workflowOperations } from 'temporal-web-core';
import { fixtureTransport } from './workflow-assertions.ts';

export async function verifyWorkflowLifecycle(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  taskQueue: string;
  prefix: string;
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const { environment, namespace, taskQueue, prefix, workflowBundle } = options;
  const client = environment.client;
  const transport = fixtureTransport(client, namespace);
  const execution = (workflowId: string, runId: string) => ({
    kind: 'workflow-execution' as const,
    connectionId: 'fixture',
    namespace,
    workflowId,
    runId,
  });
  const describe = (workflowId: string, runId: string) =>
    transport.execute(workflowOperations.describe, {
      selector: execution(workflowId, runId),
    });

  const running = await client.workflow.start('probeWorkflow', {
    workflowId: `${prefix}-canceled`,
    taskQueue,
    args: ['cancellation'],
    workflowExecutionTimeout: '10s',
  });
  assert.equal(
    (await describe(running.workflowId, running.firstExecutionRunId)).status,
    1,
  );
  await transport.execute(workflowOperations.requestCancellation, {
    execution: execution(running.workflowId, running.firstExecutionRunId),
    requestId: randomUUID(),
  });
  await assert.rejects(running.result(), /cancell?ed/i);
  assert.equal(
    (await describe(running.workflowId, running.firstExecutionRunId)).status,
    4,
  );

  const failed = await client.workflow.start('failureWorkflow', {
    workflowId: `${prefix}-failed`,
    taskQueue,
    workflowExecutionTimeout: '10s',
  });
  await assert.rejects(failed.result());
  assert.equal(
    (await describe(failed.workflowId, failed.firstExecutionRunId)).status,
    3,
  );

  const offlineQueue = `${prefix}-offline`;
  const terminated = await client.workflow.start('probeWorkflow', {
    workflowId: `${prefix}-terminated`,
    taskQueue: offlineQueue,
    args: ['termination'],
    workflowExecutionTimeout: '10s',
  });
  await transport.execute(workflowOperations.terminate, {
    execution: execution(terminated.workflowId, terminated.firstExecutionRunId),
    reason: 'fixture terminated',
  });
  await assert.rejects(terminated.result());
  assert.equal(
    (await describe(terminated.workflowId, terminated.firstExecutionRunId))
      .status,
    5,
  );

  const timedOut = await client.workflow.start('probeWorkflow', {
    workflowId: `${prefix}-timeout`,
    taskQueue: offlineQueue,
    args: ['timeout'],
    workflowExecutionTimeout: '1s',
  });
  await assert.rejects(timedOut.result());
  assert.equal(
    (await describe(timedOut.workflowId, timedOut.firstExecutionRunId)).status,
    7,
  );

  const started = await transport.execute(workflowOperations.signalWithStart, {
    namespace,
    taskQueue: offlineQueue,
    workflowType: 'probeWorkflow',
    workflowId: `${prefix}-delayed-signal`,
    requestId: randomUUID(),
    executionTimeout: { seconds: '20', nanos: 0 },
    arguments: { encoding: 'application', values: ['offline'] },
    signalName: 'finishProbe',
    signalArguments: { encoding: 'application', values: ['handled'] },
  });
  assert.equal(started.outcome, 'accepted');
  assert.equal(
    (await describe(started.execution.workflowId, started.execution.runId))
      .status,
    1,
  );
  const late = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue: offlineQueue,
    workflowBundle,
    activities: { echoActivity: async (value: string) => value },
  });
  await late.runUntil(async () => {
    assert.equal(
      await client.workflow
        .getHandle(started.execution.workflowId, started.execution.runId)
        .result(),
      'handled',
    );
  });

  const retried = await client.workflow.start('retryWorkflow', {
    workflowId: `${prefix}-retry`,
    taskQueue,
    retry: { maximumAttempts: 2, initialInterval: '100ms' },
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await retried.result(), 2);
  assert.equal(
    (await describe(retried.workflowId, retried.firstExecutionRunId)).status,
    3,
  );

  const advanced = await client.workflow.start('advancingWorkflow', {
    workflowId: `${prefix}-continued`,
    taskQueue,
    args: [2],
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await advanced.result(), 0);
  assert.equal(
    (await describe(advanced.workflowId, advanced.firstExecutionRunId)).status,
    6,
  );
  const latest = await transport.execute(workflowOperations.describe, {
    selector: {
      kind: 'workflow-chain',
      connectionId: 'fixture',
      namespace,
      workflowId: advanced.workflowId,
    },
  });
  assert.notEqual(latest.execution.runId, advanced.firstExecutionRunId);

  const parent = await client.workflow.start('parentWorkflow', {
    workflowId: `${prefix}-parent`,
    taskQueue,
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await parent.result(), 'child');
  const parentHistory = await transport.execute(workflowOperations.history, {
    execution: execution(parent.workflowId, parent.firstExecutionRunId),
  });
  assert.ok(
    parentHistory.entries.some(
      (entry) => entry.observation.childWorkflowExecutionStartedEventAttributes,
    ),
  );
  return {
    canceled: execution(running.workflowId, running.firstExecutionRunId),
    failed: execution(failed.workflowId, failed.firstExecutionRunId),
    terminated: execution(
      terminated.workflowId,
      terminated.firstExecutionRunId,
    ),
    timedOut: execution(timedOut.workflowId, timedOut.firstExecutionRunId),
    offlineSignal: started.execution,
    retryInitial: execution(retried.workflowId, retried.firstExecutionRunId),
    continueAsNew: {
      firstRunId: advanced.firstExecutionRunId,
      latest: latest.execution,
    },
  };
}

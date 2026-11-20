import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  wireRecordSchema,
  workflowControlOperations,
  workflowOperations,
} from 'temporal-integration';
import { operationErrorMatches, until } from './environment.ts';
import { verifyWorkflowRelationships } from './workflow-relationship-assertions.ts';
import { fixtureTransport } from './workflow-assertions.ts';

const { WorkflowExecutionStatus } = proto.temporal.api.enums.v1;

export async function verifyWorkflowLifecycle(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  secondNamespace: string;
  pauseEnabled: boolean;
  taskQueue: string;
  prefix: string;
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const {
    environment,
    namespace,
    secondNamespace,
    taskQueue,
    prefix,
    workflowBundle,
    pauseEnabled,
  } = options;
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

  const pausedWorkflow = await client.workflow.start('probeWorkflow', {
    workflowId: `${prefix}-paused`,
    taskQueue,
    args: ['ready to pause'],
    workflowExecutionTimeout: '30s',
  });
  const pauseTarget = execution(
    pausedWorkflow.workflowId,
    pausedWorkflow.firstExecutionRunId,
  );
  assert.equal(await pausedWorkflow.query('probeState'), 'ready to pause');
  const requestPause = transport.execute(workflowControlOperations.pause, {
    execution: pauseTarget,
    requestId: randomUUID(),
    reason: 'fixture pause',
  });
  if (!pauseEnabled) {
    await assert.rejects(
      requestPause,
      operationErrorMatches('DISABLED', 'rejected'),
    );
    await pausedWorkflow.signal('finishProbe', 'pause disabled');
    assert.equal(await pausedWorkflow.result(), 'pause disabled');
    return { pause: { execution: pauseTarget, supported: false } };
  }
  assert.equal((await requestPause).outcome, 'accepted');
  const paused = await describe(pauseTarget.workflowId, pauseTarget.runId);
  assert.equal(
    paused.status,
    WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_PAUSED,
  );
  assert.equal(
    wireRecordSchema.parse(
      wireRecordSchema.parse(paused.observation.workflowExtendedInfo).pauseInfo,
    ).reason,
    'fixture pause',
  );
  await transport.execute(workflowOperations.signal, {
    execution: pauseTarget,
    requestId: randomUUID(),
    name: 'finishProbe',
    arguments: { encoding: 'application', values: ['handled after resume'] },
  });
  const pausedHistory = await until(
    'Signal recorded during Workflow pause',
    (signal) =>
      transport.execute(
        workflowOperations.history,
        { execution: pauseTarget },
        { signal },
      ),
    (page) =>
      page.entries.some(
        ({ observation }) =>
          observation.workflowExecutionSignaledEventAttributes,
      ),
  );
  const signalPosition = pausedHistory.entries.findIndex(
    ({ observation }) => observation.workflowExecutionSignaledEventAttributes,
  );
  assert.ok(
    pausedHistory.entries
      .slice(0, signalPosition)
      .some(
        ({ observation }) => observation.workflowExecutionPausedEventAttributes,
      ),
  );
  assert.ok(
    pausedHistory.entries
      .slice(signalPosition + 1)
      .every(
        ({ observation }) => !observation.workflowTaskScheduledEventAttributes,
      ),
  );
  assert.equal(
    (await describe(pauseTarget.workflowId, pauseTarget.runId)).status,
    WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_PAUSED,
  );
  assert.equal(
    (
      await transport.execute(workflowControlOperations.resume, {
        execution: pauseTarget,
        requestId: randomUUID(),
        reason: 'fixture resume',
      })
    ).outcome,
    'accepted',
  );
  assert.equal(await pausedWorkflow.result(), 'handled after resume');
  const unpaused = await describe(pauseTarget.workflowId, pauseTarget.runId);
  assert.equal(unpaused.status, 2);
  assert.equal(
    wireRecordSchema.parse(unpaused.observation.workflowExtendedInfo).pauseInfo,
    undefined,
  );
  const unpausedHistory = await transport.execute(workflowOperations.history, {
    execution: pauseTarget,
  });
  assert.ok(
    unpausedHistory.entries.some(
      ({ observation }) => observation.workflowExecutionUnpausedEventAttributes,
    ),
  );
  const pause = {
    execution: pauseTarget,
    supported: true,
    signalHandledAfterResume: true,
  };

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

  return {
    canceled: execution(running.workflowId, running.firstExecutionRunId),
    failed: execution(failed.workflowId, failed.firstExecutionRunId),
    terminated: execution(
      terminated.workflowId,
      terminated.firstExecutionRunId,
    ),
    timedOut: execution(timedOut.workflowId, timedOut.firstExecutionRunId),
    offlineSignal: started.execution,
    pause,
    relationships: await verifyWorkflowRelationships({
      client,
      namespace,
      secondNamespace,
      taskQueue,
      prefix,
    }),
  };
}

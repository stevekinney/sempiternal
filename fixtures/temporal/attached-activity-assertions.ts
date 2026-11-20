import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import {
  activityOperations as activities,
  wireRecordSchema,
} from 'temporal-integration';
import type {
  OperationTransport,
  WorkflowExecution,
} from 'temporal-integration';
import type { RegisteredActivityTask } from './activity-assertions.ts';
import { operationErrorMatches, until } from './environment.ts';
import type { deferredActivityWorkflow } from './workflows.ts';

export async function verifyAttachedActivities(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  prefix: string;
  attachedQueue: string;
  transport: OperationTransport;
  unauthorized: OperationTransport;
  registered: ReadonlyMap<string, RegisteredActivityTask>;
  deferredActivity: () => Promise<never>;
}) {
  const {
    environment,
    namespace,
    prefix,
    attachedQueue,
    transport,
    unauthorized,
    registered,
  } = options;
  const service = environment.connection.workflowService;
  const empty = { encoding: 'application' as const, values: [] };
  const result = {
    encoding: 'application' as const,
    values: ['externally-completed'],
  };
  const knownDuration = { seconds: '9', nanos: 0 };
  const start = async (
    scenario: string,
    mode: Parameters<typeof deferredActivityWorkflow>[2] = 'single-attempt',
    queue = attachedQueue,
  ) => {
    const activityId = `${prefix}-attached-${scenario}`;
    const workflow = await environment.client.workflow.start<
      typeof deferredActivityWorkflow
    >('deferredActivityWorkflow', {
      workflowId: activityId,
      taskQueue: attachedQueue,
      args: [activityId, queue, mode],
      workflowExecutionTimeout: '40s',
    });
    const execution: WorkflowExecution = {
      namespace,
      kind: 'workflow-execution',
      connectionId: transport.context.connectionId,
      workflowId: workflow.workflowId,
      runId: workflow.firstExecutionRunId,
    };
    const pending = (signal: AbortSignal) =>
      environment.connection.withAbortSignal(signal, async () =>
        (
          await service.describeWorkflowExecution({ namespace, execution })
        ).pendingActivities.find((item) => item.activityId === activityId),
      );
    const identity = { addressing: 'identity' as const, execution, activityId };
    const waitForAttempt = async (attempt: number) => {
      // Observe the retained attempt in Temporal and the token captured by the real Worker.
      const captured = () =>
        [...registered.values()].find(
          (entry) =>
            entry.activityId === activityId && entry.attempt === attempt,
        );
      await until(
        `attached Activity attempt ${attempt}`,
        pending,
        (item) =>
          item?.attempt === attempt &&
          item.state === 2 &&
          captured() !== undefined,
      );
      const task = captured();
      assert.ok(task);
      return {
        addressing: 'token' as const,
        namespace,
        taskToken: task.taskToken,
      };
    };
    return {
      workflow,
      execution,
      activityId,
      identity,
      pending,
      waitForAttempt,
    };
  };

  const retrying = await start('retry', 'retry');
  const first = await retrying.waitForAttempt(1);
  await assert.rejects(
    unauthorized.execute(activities.completeAttached, {
      target: first,
      result,
    }),
    operationErrorMatches('FORBIDDEN', 'not-dispatched'),
  );
  await assert.rejects(
    transport.execute(activities.heartbeatAttached, {
      target: {
        ...retrying.identity,
        execution: { ...retrying.execution, runId: randomUUID() },
      },
      details: empty,
    }),
    operationErrorMatches('NOT_FOUND'),
  );
  await transport.execute(activities.heartbeatAttached, {
    target: first,
    details: { encoding: 'application', values: ['first-external-heartbeat'] },
  });
  await until(
    'accepted token heartbeat',
    retrying.pending,
    (pending) => pending?.heartbeatDetails?.payloads?.length === 1,
  );
  await transport.execute(activities.failAttached, {
    target: first,
    failure: {
      message: 'fixture retryable attempt',
      type: 'FixtureActivityRetry',
      details: ['retained-by-Temporal'],
    },
  });
  const second = await retrying.waitForAttempt(2);
  const retryDescription = await retrying.pending(AbortSignal.timeout(5000));
  assert.equal(
    retryDescription?.lastFailure?.applicationFailureInfo?.type,
    'FixtureActivityRetry',
  );
  const openHistory = await retrying.workflow.fetchHistory();
  assert.ok(openHistory.events);
  assert.equal(
    openHistory.events.some((event) => event.activityTaskFailedEventAttributes),
    false,
  );
  await assert.rejects(
    transport.execute(activities.completeAttached, { target: first, result }),
    operationErrorMatches('NOT_FOUND'),
  );
  await transport.execute(activities.heartbeatAttached, {
    target: retrying.identity,
    details: result,
  });
  await transport.execute(activities.completeAttached, {
    target: second,
    result,
  });
  assert.equal(await retrying.workflow.result(), 'externally-completed');
  await assert.rejects(
    transport.execute(activities.heartbeatAttached, {
      target: retrying.identity,
      details: empty,
    }),
    operationErrorMatches('NOT_FOUND'),
  );

  const failed = await start('failed');
  await failed.waitForAttempt(1);
  await transport.execute(activities.failAttached, {
    target: failed.identity,
    failure: {
      message: 'fixture terminal failure',
      type: 'FixtureActivityFailure',
      nonRetryable: true,
    },
  });
  await assert.rejects(failed.workflow.result());
  assert.ok(
    (await failed.workflow.fetchHistory()).events?.some(
      (event) => event.activityTaskFailedEventAttributes,
    ),
  );

  const canceled = [];
  for (const addressing of ['identity', 'token'] as const) {
    const execution = await start(`canceled-${addressing}`);
    const token = await execution.waitForAttempt(1);
    await execution.workflow.cancel();
    const target = addressing === 'token' ? token : execution.identity;
    await until(
      'cancellation delivered through heartbeat',
      (signal) =>
        transport.execute(
          activities.heartbeatAttached,
          { target, details: empty },
          { signal },
        ),
      ({ observation }) => observation.cancelRequested === true,
    );
    await transport.execute(activities.reportAttachedCancellation, {
      target,
      details: empty,
    });
    await assert.rejects(execution.workflow.result());
    assert.ok(
      (await execution.workflow.fetchHistory()).events?.some(
        (event) => event.activityTaskCanceledEventAttributes,
      ),
    );
    canceled.push(execution.execution);
  }

  const expired = await start('expired', 'expire');
  const expiredToken = await expired.waitForAttempt(1);
  await assert.rejects(expired.workflow.result());
  await assert.rejects(
    transport.execute(activities.completeAttached, {
      target: expiredToken,
      result,
    }),
    operationErrorMatches('NOT_FOUND'),
  );

  const offlineQueue = `${attachedQueue}-offline`;
  const paused = await start('paused', 'single-attempt', offlineQueue);
  await until(
    'queued attached Activity',
    paused.pending,
    (item) => item?.state === 1,
  );
  const operatorTarget = {
    execution: paused.execution,
    activityId: paused.activityId,
  };
  await transport.execute(activities.pauseAttached, {
    ...operatorTarget,
    requestId: randomUUID(),
    reason: 'fixture operator pause',
  });
  await until(
    'paused attached Activity',
    paused.pending,
    (item) => item?.paused === true,
  );
  const updated = await transport.execute(activities.updateAttachedOptions, {
    ...operatorTarget,
    change: { kind: 'set', options: { startToCloseTimeout: knownDuration } },
  });
  assert.equal(
    wireRecordSchema.parse(
      wireRecordSchema.parse(updated.observation.activityOptions)
        .startToCloseTimeout,
    ).seconds,
    '9',
  );
  await transport.execute(activities.resetAttached, {
    ...operatorTarget,
    resetHeartbeat: true,
    keepPaused: true,
  });
  await until(
    'still paused after attached reset',
    paused.pending,
    (item) => item?.paused === true,
  );
  await transport.execute(activities.updateAttachedOptions, {
    ...operatorTarget,
    change: { kind: 'restore-original' },
  });
  await transport.execute(activities.resumeAttached, {
    ...operatorTarget,
    resetAttempts: true,
  });
  await until(
    'resumed attached Activity',
    paused.pending,
    (item) => item?.state === 1 && !item.paused,
  );
  const lateWorker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue: offlineQueue,
    activities: { deferredActivity: options.deferredActivity },
  });
  await lateWorker.runUntil(async () => {
    await paused.waitForAttempt(1);
    await transport.execute(activities.completeAttached, {
      target: paused.identity,
      result,
    });
    assert.equal(await paused.workflow.result(), 'externally-completed');
  });

  return {
    retrying: retrying.execution,
    failed: failed.execution,
    canceled,
    expired: expired.execution,
    paused: paused.execution,
  };
}

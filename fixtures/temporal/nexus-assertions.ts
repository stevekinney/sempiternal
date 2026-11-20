import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  nexusOperations,
  wireRecordSchema,
  workerOperations,
  workflowOperations,
} from 'temporal-integration';
import type {
  OperationTransport,
  WorkflowExecution,
} from 'temporal-integration';
import { operationErrorMatches, until } from './environment.ts';
import { echoHandler } from './nexus-handler.ts';
import { verifyStandaloneNexus } from './standalone-nexus-assertions.ts';
import type { nexusCallerWorkflow } from './workflows.ts';

const { EventType, NexusOperationExecutionStatus, PendingNexusOperationState } =
  proto.temporal.api.enums.v1;

export async function verifyNexus(options: {
  environment: TestWorkflowEnvironment;
  transport: OperationTransport;
  endpointObserver: OperationTransport;
  namespace: string;
  handlerNamespace: string;
  taskQueue: string;
  prefix: string;
  workflowBundle: WorkflowBundleWithSourceMap;
  standaloneEnabled: boolean;
}) {
  const {
    environment,
    transport,
    endpointObserver,
    namespace,
    handlerNamespace,
    taskQueue,
    prefix,
    workflowBundle,
    standaloneEnabled,
  } = options;
  const endpointName = `${prefix}-echo`;
  const handlerTaskQueue = `${prefix}-nexus-handler`;
  const offlineQueue = `${prefix}-nexus-offline`;
  const created = await transport.execute(nexusOperations.createEndpoint, {
    name: endpointName,
    targetNamespace: handlerNamespace,
    taskQueue: offlineQueue,
  });
  const endpoint = wireRecordSchema.parse(created.observation.endpoint);
  assert.ok(
    typeof endpoint.id === 'string' && typeof endpoint.version === 'string',
  );
  const endpointId = endpoint.id;
  const call = async (
    name: string,
    operation: Parameters<typeof nexusCallerWorkflow>[1],
    timeout?: number,
  ) => {
    const handle = await environment.client.workflow.start<
      typeof nexusCallerWorkflow
    >('nexusCallerWorkflow', {
      taskQueue,
      workflowId: `${prefix}-caller-${name}`,
      workflowExecutionTimeout: '30s',
      args: [endpointName, operation, name, timeout],
    });
    const execution: WorkflowExecution = {
      kind: 'workflow-execution',
      connectionId: 'fixture',
      namespace,
      workflowId: handle.workflowId,
      runId: handle.firstExecutionRunId,
    };
    const schedule = await until(
      'Nexus scheduling in the caller history',
      (signal) =>
        transport.execute(
          workflowOperations.history,
          { execution },
          { signal },
        ),
      ({ entries }) =>
        entries.some(
          (event) =>
            event.eventType === EventType.EVENT_TYPE_NEXUS_OPERATION_SCHEDULED,
        ),
    );
    const scheduled = schedule.entries.find(
      (event) =>
        event.eventType === EventType.EVENT_TYPE_NEXUS_OPERATION_SCHEDULED,
    );
    assert.ok(scheduled);
    const attached = (signal?: AbortSignal) =>
      transport.execute(
        nexusOperations.attached,
        { execution, scheduledEventId: scheduled.eventId },
        { signal },
      );
    return { handle, execution, attached };
  };
  const observations = await transport.execute(nexusOperations.listEndpoints, {
    name: endpointName,
    pageSize: 10,
  });
  assert.ok(
    observations.entries.some(
      (entry) => entry.id === endpointId && entry.version === endpoint.version,
    ),
  );
  const pollers = await transport.execute(workerOperations.queueSection, {
    queue: {
      kind: 'task-queue',
      connectionId: 'fixture',
      namespace: handlerNamespace,
      taskQueue: offlineQueue,
      taskType: 'nexus',
    },
    section: 'pollers',
  });
  assert.deepEqual(pollers.pollers, []);
  const timeout = await call('unreachable', 'echo', 3500);
  await assert.rejects(timeout.handle.result());
  const timedOut = await timeout.attached();
  assert.ok(
    Array.isArray(timedOut.events) &&
      timedOut.events.some(
        (entry) =>
          wireRecordSchema.parse(entry).eventType ===
          EventType.EVENT_TYPE_NEXUS_OPERATION_TIMED_OUT,
      ),
  );
  const offlineStandalone = standaloneEnabled
    ? await verifyOfflineStandaloneNexus({
        transport,
        namespace,
        prefix,
        endpointName,
      })
    : undefined;

  const update = {
    endpointId,
    version: endpoint.version,
    name: endpointName,
    targetNamespace: handlerNamespace,
    taskQueue: handlerTaskQueue,
  };
  await assert.rejects(
    endpointObserver.execute(nexusOperations.updateEndpoint, update),
    operationErrorMatches('FORBIDDEN', 'not-dispatched'),
  );
  assert.deepEqual(
    (
      await endpointObserver.execute(nexusOperations.describeEndpoint, {
        endpointId,
      })
    ).endpoint,
    endpoint,
  );
  const changed = wireRecordSchema.parse(
    (await transport.execute(nexusOperations.updateEndpoint, update))
      .observation.endpoint,
  );
  assert.ok(
    typeof changed.version === 'string' && changed.version !== endpoint.version,
  );
  await assert.rejects(
    transport.execute(nexusOperations.updateEndpoint, update),
    operationErrorMatches('CONFLICT', 'rejected'),
  );
  const described = wireRecordSchema.parse(
    (await transport.execute(nexusOperations.describeEndpoint, { endpointId }))
      .endpoint,
  );
  const expectedTarget = wireRecordSchema.parse(
    wireRecordSchema.parse(described.spec).target,
  );
  assert.deepEqual(expectedTarget.worker, {
    namespace: handlerNamespace,
    taskQueue: handlerTaskQueue,
  });
  assert.equal(described.version, changed.version);

  const releaseRetry = Promise.withResolvers<void>();
  const remote = await Worker.create({
    connection: environment.nativeConnection,
    namespace: handlerNamespace,
    taskQueue: handlerTaskQueue,
    workflowBundle,
    nexusServices: [echoHandler(prefix, releaseRetry.promise)],
  });
  const handlerClient = new Client({
    connection: environment.connection,
    namespace: handlerNamespace,
  });
  const result = await remote.runUntil(async () => {
    try {
      const synchronous = await call('synchronous', 'echo');
      assert.equal(await synchronous.handle.result(), 'sync:synchronous');
      const synchronousObservation = await synchronous.attached();
      assert.ok(Array.isArray(synchronousObservation.events));
      assert.equal(
        synchronousObservation.events.some(
          (entry) =>
            wireRecordSchema.parse(entry).eventType ===
            EventType.EVENT_TYPE_NEXUS_OPERATION_STARTED,
        ),
        false,
      );
      const asynchronous = await call('asynchronous', 'delayed');
      assert.equal(await asynchronous.handle.result(), 'async:asynchronous');
      assert.ok(Array.isArray((await asynchronous.attached()).events));

      const retry = await call('retrying', 'retry');
      const backingOff = await until(
        'retryable Nexus handler failure',
        retry.attached,
        (entry) =>
          !!wireRecordSchema.parse(entry.pending ?? {}).lastAttemptFailure,
      );
      const pending = wireRecordSchema.parse(backingOff.pending);
      const failure = wireRecordSchema.parse(pending.lastAttemptFailure);
      assert.ok(failure.message);
      releaseRetry.resolve();
      assert.equal(await retry.handle.result(), 'retried:retrying');

      const terminal = await call('rejected', 'fail');
      await assert.rejects(terminal.handle.result());
      const rejected = await terminal.attached();
      assert.ok(Array.isArray(rejected.events));
      const failed = rejected.events
        .map((event) => wireRecordSchema.parse(event))
        .find(
          (event) =>
            event.eventType === EventType.EVENT_TYPE_NEXUS_OPERATION_FAILED,
        );
      assert.ok(failed);
      const terminalFailure = wireRecordSchema.parse(
        wireRecordSchema.parse(failed.nexusOperationFailedEventAttributes)
          .failure,
      );
      assert.ok(terminalFailure.nexusOperationExecutionFailureInfo);
      assert.ok(terminalFailure.cause);
      assert.equal(rejected.pending, undefined);

      const cancellation = await call('cancel-first', 'hold');
      const started = await until(
        'asynchronous Nexus operation starts',
        cancellation.attached,
        (entry) =>
          wireRecordSchema.parse(entry.pending ?? {}).state ===
          PendingNexusOperationState.PENDING_NEXUS_OPERATION_STATE_STARTED,
      );
      assert.ok(wireRecordSchema.parse(started.pending).operationToken);
      assert.ok(Array.isArray(started.events));
      const startEvent = started.events
        .map((event) => wireRecordSchema.parse(event))
        .find(
          (event) =>
            event.eventType === EventType.EVENT_TYPE_NEXUS_OPERATION_STARTED,
        );
      assert.ok(startEvent && Array.isArray(startEvent.links));
      const handlerLink = startEvent.links
        .map((link) =>
          wireRecordSchema.parse(
            wireRecordSchema.parse(link).workflowEvent ?? {},
          ),
        )
        .find(
          (link) =>
            link.namespace === handlerNamespace &&
            link.workflowId === `${prefix}-nexus-held-cancel-first`,
        );
      assert.ok(
        handlerLink &&
          typeof handlerLink.workflowId === 'string' &&
          typeof handlerLink.runId === 'string',
      );
      const handler = handlerClient.workflow.getHandle(
        handlerLink.workflowId,
        handlerLink.runId,
      );
      const handlerHistory = await transport.execute(
        workflowOperations.history,
        {
          execution: {
            kind: 'workflow-execution',
            connectionId: 'fixture',
            namespace: handlerNamespace,
            workflowId: handlerLink.workflowId,
            runId: handlerLink.runId,
          },
        },
      );
      const [handlerStart] = handlerHistory.entries;
      assert.ok(handlerStart);
      assert.equal(
        handlerStart.eventId,
        wireRecordSchema.parse(handlerLink.eventRef).eventId,
      );
      assert.equal(
        handlerStart.eventType,
        EventType.EVENT_TYPE_WORKFLOW_EXECUTION_STARTED,
      );
      const attributes = wireRecordSchema.parse(
        handlerStart.observation.workflowExecutionStartedEventAttributes,
      );
      assert.equal(
        wireRecordSchema.parse(attributes.workflowType).name,
        'nexusHeldWorkflow',
      );
      assert.ok(
        Array.isArray(attributes.completionCallbacks) &&
          attributes.completionCallbacks.length > 0,
      );
      await cancellation.handle.cancel();
      const beforeRelease = await until(
        'Nexus cancellation request while operation is pending',
        cancellation.attached,
        (entry) =>
          !!wireRecordSchema.parse(entry.pending ?? {}).cancellationInfo,
      );
      assert.ok(
        Array.isArray(beforeRelease.events) &&
          beforeRelease.events.some(
            (entry) =>
              wireRecordSchema.parse(entry).eventType ===
              EventType.EVENT_TYPE_NEXUS_OPERATION_CANCEL_REQUESTED,
          ),
      );
      await until(
        'Nexus handler receives the cancellation request',
        (signal) =>
          handlerClient.connection.withAbortSignal(signal, () =>
            handler.fetchHistory(),
          ),
        ({ events }) =>
          !!events?.some(
            (event) =>
              event.eventType ===
              EventType.EVENT_TYPE_WORKFLOW_EXECUTION_CANCEL_REQUESTED,
          ),
      );
      await handler.signal('finishProbe', 'release');
      await assert.rejects(cancellation.handle.result());
      const canceled = await cancellation.attached();
      assert.ok(
        Array.isArray(canceled.events) &&
          canceled.events.some(
            (entry) =>
              wireRecordSchema.parse(entry).eventType ===
              EventType.EVENT_TYPE_NEXUS_OPERATION_CANCELED,
          ),
      );

      const standalone = await verifyStandaloneNexus({
        transport,
        namespace,
        prefix,
        endpointName,
        handlerNamespace,
        handlerClient,
        enabled: standaloneEnabled,
      });
      return {
        standalone,
        offlineStandalone,
        canceledRunId: cancellation.execution.runId,
        handlerRunId: handlerLink.runId,
      };
    } finally {
      releaseRetry.resolve();
    }
  });
  await transport.execute(nexusOperations.deleteEndpoint, {
    endpointId,
    version: changed.version,
  });
  await assert.rejects(
    transport.execute(nexusOperations.describeEndpoint, { endpointId }),
    operationErrorMatches('NOT_FOUND'),
  );
  return {
    ...result,
    endpointId,
    endpointVersion: changed.version,
    callerNamespace: namespace,
    handlerNamespace,
  };
}

async function verifyOfflineStandaloneNexus(options: {
  transport: OperationTransport;
  namespace: string;
  prefix: string;
  endpointName: string;
}) {
  const { transport, namespace, prefix, endpointName } = options;
  const status = NexusOperationExecutionStatus;
  const start = async (suffix: string) => {
    const operationId = `${prefix}-standalone-offline-${suffix}`;
    const { runId } = await transport.execute(nexusOperations.start, {
      namespace,
      operationId,
      requestId: randomUUID(),
      endpoint: endpointName,
      service: 'toolkit-echo',
      operation: 'echo',
      input: { encoding: 'application', values: [suffix] },
      scheduleToCloseTimeout: { seconds: '15', nanos: 0 },
      scheduleToStartTimeout: { seconds: '3', nanos: 0 },
    });
    return { namespace, operationId, runId };
  };
  const expired = await start('timeout');
  const terminated = await start('terminate');
  assert.equal(
    (
      await transport.execute(nexusOperations.terminate, {
        ...terminated,
        reason: 'terminate while the handler is offline',
        requestId: randomUUID(),
      })
    ).outcome,
    'accepted',
  );
  const terminatedResult = await transport.execute(nexusOperations.describe, {
    ...terminated,
    includeOutcome: true,
  });
  assert.equal(
    wireRecordSchema.parse(terminatedResult.info).status,
    status.NEXUS_OPERATION_EXECUTION_STATUS_TERMINATED,
  );
  assert.ok(terminatedResult.failure);
  const expiredResult = await until(
    'standalone Nexus reaches its schedule-to-start timeout',
    (signal) =>
      transport.execute(
        nexusOperations.describe,
        { ...expired, includeOutcome: true },
        { signal },
      ),
    (result) =>
      wireRecordSchema.parse(result.info).status ===
      status.NEXUS_OPERATION_EXECUTION_STATUS_TIMED_OUT,
  );
  assert.ok(expiredResult.failure);
  const expiredInfo = wireRecordSchema.parse(expiredResult.info);
  assert.equal(
    wireRecordSchema.parse(expiredInfo.scheduleToStartTimeout).seconds,
    '3',
  );
  return { expired, terminated };
}

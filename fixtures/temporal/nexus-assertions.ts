import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  readTaskQueueSection,
  inspectHistoryEventDetails,
  nexusOperations,
  operationPlanOperations,
  workflowOperations,
} from 'sempiternal-web';
import type { OperationTransport, WorkflowExecution } from 'sempiternal-web';
import { operationErrorMatches, until } from './environment.ts';
import { echoHandler } from './nexus-handler.ts';
import { verifyStandaloneNexus } from './standalone-nexus-assertions.ts';
import type { nexusCallerWorkflow } from './workflows.ts';

const { EventType } = proto.temporal.api.enums.v1;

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
  const endpoint = created.endpoint;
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
  const pollers = await readTaskQueueSection(
    transport,
    {
      kind: 'task-queue',
      connectionId: 'fixture',
      namespace: handlerNamespace,
      taskQueue: offlineQueue,
      taskType: 'nexus',
    },
    'pollers',
  );
  assert.deepEqual(pollers.pollers, []);
  const timeout = await call('unreachable', 'echo', 3500);
  await assert.rejects(timeout.handle.result());
  const timedOut = await timeout.attached();
  assert.ok(
    timedOut.events.some((entry) => entry.type === 'nexus-operation-timed-out'),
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
  const changed = (
    await transport.execute(nexusOperations.updateEndpoint, update)
  ).endpoint;
  assert.ok(
    typeof changed.version === 'string' && changed.version !== endpoint.version,
  );
  await assert.rejects(
    transport.execute(nexusOperations.updateEndpoint, update),
    operationErrorMatches('CONFLICT', 'rejected'),
  );
  const described = (
    await transport.execute(nexusOperations.describeEndpoint, { endpointId })
  ).endpoint;
  assert.deepEqual(described.target, {
    type: 'worker',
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

      assert.equal(
        synchronousObservation.events.some(
          (entry) => entry.type === 'nexus-operation-started',
        ),
        false,
      );
      const asynchronous = await call('asynchronous', 'delayed');
      assert.equal(await asynchronous.handle.result(), 'async:asynchronous');
      assert.ok((await asynchronous.attached()).events.length);

      const retry = await call('retrying', 'retry');
      const backingOff = await until(
        'retryable Nexus handler failure',
        retry.attached,
        (entry) => !!entry.pending?.lastAttemptFailure,
      );
      assert.ok(backingOff.pending?.lastAttemptFailure?.message);
      releaseRetry.resolve();
      assert.equal(await retry.handle.result(), 'retried:retrying');

      const terminal = await call('rejected', 'fail');
      await assert.rejects(terminal.handle.result());
      const rejected = await terminal.attached();

      const failed = rejected.events.find(
        (event) => event.type === 'nexus-operation-failed',
      );
      assert.ok(failed);
      const terminalFailure = inspectHistoryEventDetails(failed).failure;
      assert.equal(terminalFailure?.info.type, 'nexus-operation-execution');
      assert.ok(terminalFailure?.cause);
      assert.equal(rejected.pending, undefined);

      const cancellation = await call('cancel-first', 'hold');
      const started = await until(
        'asynchronous Nexus operation starts',
        cancellation.attached,
        (entry) => entry.pending?.state === 'started',
      );
      assert.ok(started.pending?.operationToken);

      const startEvent = started.events.find(
        (event) => event.type === 'nexus-operation-started',
      );
      assert.ok(startEvent);
      const handlerLink = inspectHistoryEventDetails(startEvent).links.find(
        (link) =>
          link.type === 'workflow-event' &&
          link.namespace === handlerNamespace &&
          link.workflowId === `${prefix}-nexus-held-cancel-first`,
      );
      assert.ok(
        handlerLink?.type === 'workflow-event' &&
          handlerLink.reference.type === 'event' &&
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
      assert.equal(handlerStart.eventId, handlerLink.reference.eventId);
      assert.equal(
        handlerStart.eventType,
        EventType.EVENT_TYPE_WORKFLOW_EXECUTION_STARTED,
      );
      assert.equal(handlerStart.type, 'workflow-execution-started');
      const details = inspectHistoryEventDetails(handlerStart);
      assert.equal(details.workflowType, 'nexusHeldWorkflow');
      assert.ok(
        details.callbacks.some((callback) => callback.type !== 'unknown'),
      );
      await cancellation.handle.cancel();
      const beforeRelease = await until(
        'Nexus cancellation request while operation is pending',
        cancellation.attached,
        (entry) => !!entry.pending?.cancellationInfo,
      );
      assert.ok(
        beforeRelease.events.some(
          (entry) => entry.type === 'nexus-operation-cancel-requested',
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
        canceled.events.some(
          (entry) => entry.type === 'nexus-operation-canceled',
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
  await assert.rejects(
    transport.execute(operationPlanOperations.prepare, {
      request: {
        operation: 'nexus-endpoint.delete',
        input: { endpointId, version: endpoint.version },
      },
    }),
    operationErrorMatches('CONFLICT', 'not-dispatched'),
  );
  const deletion = await transport.execute(operationPlanOperations.prepare, {
    request: {
      operation: 'nexus-endpoint.delete',
      input: { endpointId, version: changed.version },
    },
  });
  assert.equal(deletion.preconditions[0]?.revision, changed.version);
  assert.ok(deletion.preconditions[0]?.clusterId);
  await transport.execute(operationPlanOperations.apply, {
    plan: deletion,
    confirm: deletion.digest,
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
  const termination = await transport.execute(operationPlanOperations.prepare, {
    request: {
      operation: 'standalone-nexus.terminate',
      input: {
        ...terminated,
        reason: 'terminate while the handler is offline',
        requestId: randomUUID(),
      },
    },
  });
  assert.equal(
    (
      await transport.execute(operationPlanOperations.apply, {
        plan: termination,
        confirm: termination.digest,
      })
    ).outcome,
    'accepted',
  );
  const terminatedResult = await transport.execute(nexusOperations.describe, {
    ...terminated,
    includeOutcome: true,
  });
  assert.equal(terminatedResult.info.status, 'terminated');
  assert.equal(terminatedResult.outcome?.type, 'failure');
  const expiredResult = await until(
    'standalone Nexus reaches its schedule-to-start timeout',
    (signal) =>
      transport.execute(
        nexusOperations.describe,
        { ...expired, includeOutcome: true },
        { signal },
      ),
    (result) => result.info.status === 'timed-out',
  );
  assert.equal(expiredResult.outcome?.type, 'failure');
  assert.equal(expiredResult.info.scheduleToStartTimeout?.seconds, '3');
  return { expired, terminated };
}

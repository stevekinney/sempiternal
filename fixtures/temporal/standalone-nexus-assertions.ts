import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import { nexusOperations, wireRecordSchema } from 'temporal-gateway';
import type { OperationTransport } from 'temporal-gateway';
import { operationErrorMatches, until } from './environment.ts';

const { EventType, NexusOperationExecutionStatus, PendingNexusOperationState } =
  proto.temporal.api.enums.v1;

export async function verifyStandaloneNexus(options: {
  transport: OperationTransport;
  namespace: string;
  prefix: string;
  endpointName: string;
  handlerNamespace: string;
  handlerClient: Client;
  enabled: boolean;
}) {
  const {
    transport,
    namespace,
    prefix,
    endpointName,
    handlerNamespace,
    handlerClient,
    enabled,
  } = options;
  const start = async (
    operation: 'echo' | 'hold' | 'retry' | 'fail',
    value: string,
  ) => {
    const operationId = `${prefix}-standalone-${value}`;
    const { runId, disposition, outcome } = await transport.execute(
      nexusOperations.start,
      {
        namespace,
        operationId,
        requestId: randomUUID(),
        endpoint: endpointName,
        service: 'toolkit-echo',
        operation,
        input: { encoding: 'application', values: [value] },
        scheduleToCloseTimeout: { seconds: '15', nanos: 0 },
        scheduleToStartTimeout: { seconds: '10', nanos: 0 },
        startToCloseTimeout:
          operation === 'hold' ? { seconds: '12', nanos: 0 } : undefined,
      },
    );
    assert.equal(outcome, 'accepted');
    assert.equal(disposition, 'started');
    return { namespace, operationId, runId };
  };
  if (!enabled) {
    const disabled = operationErrorMatches('DISABLED', 'rejected');
    await assert.rejects(start('echo', 'disabled'), disabled);
    await assert.rejects(
      transport.execute(nexusOperations.count, { namespace }),
      disabled,
    );
    await assert.rejects(
      transport.execute(nexusOperations.result, {
        namespace,
        operationId: `${prefix}-missing`,
        runId: randomUUID(),
      }),
      disabled,
    );
    return { enabled };
  }
  const completed = await start('echo', 'preview');
  const result = await transport.execute(nexusOperations.result, completed);
  assert.ok(result.state === 'completed');
  const expected = Buffer.from(JSON.stringify('sync:preview')).toString(
    'base64',
  );
  assert.ok(result.outcome.type === 'success');
  assert.equal(result.outcome.payloads[0].data, expected);
  await assert.rejects(
    transport.execute(nexusOperations.cancel, {
      ...completed,
      requestId: randomUUID(),
      reason: 'completion already won',
    }),
    operationErrorMatches('CONFLICT', 'rejected'),
  );
  const described = await transport.execute(nexusOperations.describe, {
    ...completed,
    includeInput: true,
    includeOutcome: true,
  });
  assert.equal(described.runId, completed.runId);
  assert.ok(described.input);
  assert.ok(described.outcome?.type === 'success');
  assert.equal(described.outcome.payloads[0].data, expected);
  assert.equal(
    wireRecordSchema.parse(described.info).status,
    NexusOperationExecutionStatus.NEXUS_OPERATION_EXECUTION_STATUS_COMPLETED,
  );

  const retried = await start('retry', 'preview-retry');
  const retrying = await until(
    'standalone Nexus records a retryable handler failure',
    (signal) =>
      transport.execute(nexusOperations.describe, retried, { signal }),
    (result) => {
      const info = wireRecordSchema.parse(result.info);
      return (
        info.status ===
          NexusOperationExecutionStatus.NEXUS_OPERATION_EXECUTION_STATUS_RUNNING &&
        !!result.lastAttemptFailure
      );
    },
  );
  assert.ok(retrying.lastAttemptFailure?.message);
  const retryResult = await transport.execute(nexusOperations.result, retried);
  assert.ok(retryResult.state === 'completed');
  assert.ok(retryResult.outcome.type === 'success');
  assert.equal(
    retryResult.outcome.payloads[0].data,
    Buffer.from(JSON.stringify('retried:preview-retry')).toString('base64'),
  );
  const failed = await start('fail', 'preview-failure');
  const failedResult = await transport.execute(nexusOperations.result, failed);
  assert.ok(failedResult.state === 'completed');
  assert.ok(
    failedResult.outcome.type === 'failure' &&
      failedResult.outcome.failure.cause,
  );
  assert.equal(
    wireRecordSchema.parse(
      (await transport.execute(nexusOperations.describe, failed)).info,
    ).status,
    NexusOperationExecutionStatus.NEXUS_OPERATION_EXECUTION_STATUS_FAILED,
  );

  const active = await start('hold', 'standalone-cancel-first');
  const readActive = async (signal: AbortSignal) =>
    wireRecordSchema.parse(
      (await transport.execute(nexusOperations.describe, active, { signal }))
        .info,
    );
  const started = await until(
    'standalone Nexus async handler starts',
    readActive,
    (entry) =>
      entry.state ===
      PendingNexusOperationState.PENDING_NEXUS_OPERATION_STATE_STARTED,
  );
  assert.ok(started.operationToken);
  assert.ok(Array.isArray(started.links));
  const handlerId = `${prefix}-nexus-held-standalone-cancel-first`;
  const handlerLink = started.links
    .map((link) =>
      wireRecordSchema.parse(wireRecordSchema.parse(link).workflowEvent ?? {}),
    )
    .find(
      (link) =>
        link.namespace === handlerNamespace && link.workflowId === handlerId,
    );
  assert.ok(handlerLink && typeof handlerLink.runId === 'string');
  const requestId = randomUUID();
  const cancellation = {
    ...active,
    requestId,
    reason: 'standalone fixture cancellation',
  };
  assert.equal(
    (await transport.execute(nexusOperations.cancel, cancellation)).outcome,
    'accepted',
  );
  const requested = await until(
    'standalone Nexus records cancellation before closing',
    readActive,
    (entry) => !!entry.cancellationInfo,
  );
  assert.equal(
    requested.status,
    NexusOperationExecutionStatus.NEXUS_OPERATION_EXECUTION_STATUS_RUNNING,
  );
  const handler = handlerClient.workflow.getHandle(
    handlerId,
    handlerLink.runId,
  );
  await until(
    'standalone Nexus handler receives the cancellation request',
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
  const canceled = await transport.execute(nexusOperations.result, active);
  assert.ok(canceled.state === 'completed');
  assert.equal(canceled.outcome.type, 'failure');
  assert.equal(
    (await readActive(AbortSignal.timeout(5000))).status,
    NexusOperationExecutionStatus.NEXUS_OPERATION_EXECUTION_STATUS_CANCELED,
  );
  assert.equal(
    (await transport.execute(nexusOperations.cancel, cancellation)).outcome,
    'accepted',
  );
  await until(
    'owned standalone Nexus Visibility rows',
    (signal) =>
      transport.execute(
        nexusOperations.list,
        { namespace, pageSize: 20 },
        { signal },
      ),
    (result) =>
      [completed, active, retried, failed].every((target) =>
        result.entries.some(
          (entry) =>
            entry.operationId === target.operationId &&
            entry.runId === target.runId,
        ),
      ),
  );
  const count = await transport.execute(nexusOperations.count, { namespace });
  assert.ok(Number(count.count) >= 4);
  assert.equal(
    (await transport.execute(nexusOperations.delete, active)).outcome,
    'accepted',
  );
  await assert.rejects(
    transport.execute(nexusOperations.describe, active),
    operationErrorMatches('NOT_FOUND'),
  );
  return {
    enabled,
    completed,
    canceled: active,
    retried,
    failed,
    cancellationDeduplicated: true,
  };
}

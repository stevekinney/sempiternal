import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import {
  appendHistory,
  emptyHistory,
  recordedRunLineage,
  wireRecordSchema,
  workflowExecutionSchema,
  workflowOperations,
} from 'temporal-gateway';
import type { OperationInput, WorkflowExecution } from 'temporal-gateway';
import { operationErrorMatches, until } from './environment.ts';
import { fixtureTransport } from './workflow-assertions.ts';

const { ContinueAsNewInitiator, WorkflowExecutionStatus } =
  proto.temporal.api.enums.v1;

export async function verifyWorkflowRelationships({
  client,
  namespace,
  secondNamespace,
  taskQueue,
  prefix,
}: {
  client: Client;
  namespace: string;
  secondNamespace: string;
  taskQueue: string;
  prefix: string;
}) {
  const transport = fixtureTransport(client, namespace);
  const reference = (workflowId: string, runId: string) =>
    workflowExecutionSchema.parse({
      kind: 'workflow-execution',
      connectionId: transport.context.connectionId,
      namespace,
      workflowId,
      runId,
    });
  const describe = (selector: WorkflowExecution) =>
    transport.execute(workflowOperations.describe, { selector });
  const history = async (
    execution: WorkflowExecution,
    signal?: AbortSignal,
  ) => {
    const page = await transport.execute(
      workflowOperations.history,
      { execution },
      { signal },
    );
    assert.equal(page.cursor, undefined);
    return page;
  };
  const lineage = (page: Awaited<ReturnType<typeof history>>) =>
    recordedRunLineage(appendHistory(emptyHistory(page.execution), page, 128));
  const close = (execution: WorkflowExecution, value: string) =>
    transport.execute(workflowOperations.signal, {
      execution,
      requestId: randomUUID(),
      name: 'finishProbe',
      arguments: { encoding: 'application', values: [value] },
    });
  const result = (execution: WorkflowExecution) =>
    client.connection.withDeadline(Date.now() + 10_000, () =>
      client.workflow
        .getHandle(execution.workflowId, execution.runId, { followRuns: false })
        .result(),
    );

  const retry = await client.workflow.start('retryWorkflow', {
    workflowId: `${prefix}-retry`,
    taskQueue,
    retry: { maximumAttempts: 2, initialInterval: '100ms' },
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await retry.result(), 2);
  const retryFirst = reference(retry.workflowId, retry.firstExecutionRunId);
  assert.equal(
    (await describe(retryFirst)).status,
    WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_FAILED,
  );
  const retryNext = lineage(await history(retryFirst)).next?.execution;
  assert.ok(retryNext);
  const retryPage = await history(retryNext);
  const retried = lineage(retryPage);
  assert.equal(
    retried.initiator,
    ContinueAsNewInitiator.CONTINUE_AS_NEW_INITIATOR_RETRY,
  );
  assert.deepEqual(retried.first?.execution, retryFirst);
  assert.deepEqual(retried.previous?.execution, retryFirst);
  const retryStart = retryPage.entries[0];
  assert.ok(retryStart?.type === 'workflow-execution-started');
  assert.equal(retryStart.attributes.attempt, 2);
  assert.equal(
    (await describe(retryNext)).status,
    WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_COMPLETED,
  );

  const advancing = await client.workflow.start('advancingWorkflow', {
    workflowId: `${prefix}-continued`,
    taskQueue,
    args: [2],
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await advancing.result(), 0);
  const first = reference(advancing.workflowId, advancing.firstExecutionRunId);
  const continued = [first];
  let current = first;
  for (let count = 0; count < 2; count++) {
    const next = lineage(await history(current)).next?.execution;
    assert.ok(next);
    assert.ok(continued.every((run) => run.runId !== next.runId));
    const successor = lineage(await history(next));
    assert.deepEqual(successor.previous?.execution, current);
    assert.deepEqual(successor.first?.execution, first);
    assert.equal(
      successor.initiator,
      ContinueAsNewInitiator.CONTINUE_AS_NEW_INITIATOR_WORKFLOW,
    );
    assert.equal(
      (await describe(current)).status,
      WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_CONTINUED_AS_NEW,
    );
    current = next;
    continued.push(next);
  }
  assert.equal(lineage(await history(current)).next, undefined);
  const latest = await transport.execute(workflowOperations.describe, {
    selector: {
      kind: 'workflow-chain',
      connectionId: first.connectionId,
      namespace,
      workflowId: first.workflowId,
    },
  });
  assert.deepEqual(latest.execution, current);
  assert.deepEqual((await describe(first)).execution, first);

  const initial: OperationInput<typeof workflowOperations.start> = {
    namespace,
    taskQueue,
    workflowType: 'probeWorkflow',
    workflowId: `${prefix}-reuse`,
    requestId: randomUUID(),
    arguments: { encoding: 'application', values: ['first'] },
    executionTimeout: { seconds: '30', nanos: 0 },
    conflictPolicy: 'fail',
    reusePolicy: 'reject-duplicate',
  };
  const original = await transport.execute(workflowOperations.start, initial);
  assert.equal(original.disposition, 'started');
  assert.deepEqual(
    (await transport.execute(workflowOperations.start, initial)).execution,
    original.execution,
  );
  await assert.rejects(
    transport.execute(workflowOperations.start, {
      ...initial,
      requestId: randomUUID(),
    }),
    operationErrorMatches('CONFLICT', 'rejected'),
  );
  const existing = await transport.execute(workflowOperations.start, {
    ...initial,
    requestId: randomUUID(),
    conflictPolicy: 'use-existing',
  });
  assert.deepEqual(existing.execution, original.execution);
  assert.equal(existing.disposition, 'reused');
  const existingSignal = await transport.execute(
    workflowOperations.signalWithStart,
    {
      ...initial,
      requestId: randomUUID(),
      conflictPolicy: 'use-existing',
      signalName: 'finishProbe',
      signalArguments: { encoding: 'application', values: ['first'] },
    },
  );
  assert.equal(existingSignal.disposition, 'signaled-existing');
  assert.deepEqual(existingSignal.execution, original.execution);
  assert.equal(await result(original.execution), 'first');
  for (const reusePolicy of [
    'reject-duplicate',
    'allow-duplicate-failed-only',
  ] as const) {
    await assert.rejects(
      transport.execute(workflowOperations.start, {
        ...initial,
        requestId: randomUUID(),
        reusePolicy,
      }),
      operationErrorMatches('CONFLICT', 'rejected'),
    );
  }
  const reused = await transport.execute(workflowOperations.start, {
    ...initial,
    requestId: randomUUID(),
    reusePolicy: 'allow-duplicate',
  });
  assert.notEqual(reused.execution.runId, original.execution.runId);
  assert.equal(lineage(await history(reused.execution)).previous, undefined);

  const otherClient = new Client({
    connection: client.connection,
    namespace: secondNamespace,
  });
  const otherTransport = fixtureTransport(otherClient, secondNamespace);
  const other = await otherTransport.execute(workflowOperations.start, {
    ...initial,
    namespace: secondNamespace,
    requestId: randomUUID(),
  });
  assert.notEqual(other.execution.runId, reused.execution.runId);
  assert.equal(other.execution.workflowId, reused.execution.workflowId);
  await assert.rejects(
    describe(other.execution),
    operationErrorMatches('FORBIDDEN'),
  );
  await close(reused.execution, 'reused');
  assert.equal(await result(reused.execution), 'reused');
  const otherDescription = await otherTransport.execute(
    workflowOperations.describe,
    { selector: other.execution },
  );
  assert.deepEqual(otherDescription.execution, other.execution);
  assert.equal(
    otherDescription.status,
    WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_RUNNING,
  );
  await otherTransport.execute(workflowOperations.terminate, {
    execution: other.execution,
    reason: 'owned namespace comparison complete',
  });

  const cronSpec = '@every 1s';
  const cron = await transport.execute(workflowOperations.start, {
    ...initial,
    workflowId: `${prefix}-cron`,
    requestId: randomUUID(),
    cronSchedule: cronSpec,
  });
  assert.equal(lineage(await history(cron.execution)).cronSchedule, cronSpec);
  await close(cron.execution, 'first cron action');
  const cronLink = await until(
    'legacy Cron successor',
    async (signal) => lineage(await history(cron.execution, signal)).next,
    Boolean,
  );
  assert.ok(cronLink);
  const cronNext = lineage(await history(cronLink.execution));
  assert.deepEqual(cronNext.previous?.execution, cron.execution);
  assert.deepEqual(cronNext.first?.execution, cron.execution);
  assert.equal(
    cronNext.initiator,
    ContinueAsNewInitiator.CONTINUE_AS_NEW_INITIATOR_CRON_SCHEDULE,
  );
  assert.equal(cronNext.cronSchedule, cronSpec);
  await transport.execute(workflowOperations.terminate, {
    execution: cronLink.execution,
    reason: 'bounded legacy Cron proof complete',
  });
  assert.equal(
    (await describe(cronLink.execution)).status,
    WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_TERMINATED,
  );

  const parent = await client.workflow.start('parentWorkflow', {
    workflowId: `${prefix}-parent`,
    taskQueue,
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await parent.result(), 'child');
  const parentExecution = reference(
    parent.workflowId,
    parent.firstExecutionRunId,
  );
  const parentPage = await history(parentExecution);
  const childStarted = parentPage.entries.find(
    (event) => event.type === 'child-workflow-execution-started',
  )?.attributes;
  assert.ok(childStarted);
  const childIdentity = wireRecordSchema.parse(childStarted.workflowExecution);
  const child = workflowExecutionSchema.parse({
    ...parentExecution,
    ...childIdentity,
  });
  const childPage = await history(child);
  const childStart = childPage.entries[0];
  assert.ok(childStart?.type === 'workflow-execution-started');
  assert.equal(childStarted.namespace, child.namespace);
  assert.equal(
    childStart.attributes.parentWorkflowNamespace,
    parentExecution.namespace,
  );
  assert.deepEqual(childStart.attributes.parentWorkflowExecution, {
    workflowId: parentExecution.workflowId,
    runId: parentExecution.runId,
  });
  assert.equal(
    childStart.attributes.parentInitiatedEventId,
    childStarted.initiatedEventId,
  );
  assert.ok(
    parentPage.entries.some(
      ({ eventId, type }) =>
        eventId === childStarted.initiatedEventId &&
        type === 'start-child-workflow-execution-initiated',
    ),
  );

  const recipient = await transport.execute(workflowOperations.start, {
    ...initial,
    workflowId: `${prefix}-external-target`,
    requestId: randomUUID(),
  });
  const sender = await client.workflow.start('signalExactWorkflow', {
    workflowId: `${prefix}-external-sender`,
    taskQueue,
    workflowExecutionTimeout: '10s',
    args: [recipient.execution.workflowId, recipient.execution.runId],
  });
  await sender.result();
  assert.equal(await result(recipient.execution), 'external signal');
  const senderExecution = reference(
    sender.workflowId,
    sender.firstExecutionRunId,
  );
  const sent = (await history(senderExecution)).entries;
  const initiated = sent.find(
    ({ type }) => type === 'signal-external-workflow-execution-initiated',
  );
  assert.ok(initiated);
  const acknowledged = sent.find(
    (event) => event.type === 'external-workflow-execution-signaled',
  )?.attributes;
  assert.ok(acknowledged);
  assert.deepEqual(acknowledged.workflowExecution, {
    workflowId: recipient.execution.workflowId,
    runId: recipient.execution.runId,
  });
  assert.equal(acknowledged.namespace, recipient.execution.namespace);
  assert.equal(acknowledged.initiatedEventId, initiated.eventId);
  const received = (await history(recipient.execution)).entries.find(
    (event) => event.type === 'workflow-execution-signaled',
  )?.attributes;
  assert.ok(received);
  assert.equal(received.signalName, 'finishProbe');
  assert.deepEqual(received.externalWorkflowExecution, {
    workflowId: senderExecution.workflowId,
    runId: senderExecution.runId,
  });

  return {
    retry: [retryFirst, retryNext],
    continueAsNew: continued,
    cron: [cron.execution, cronLink.execution],
    reused: [original.execution, reused.execution, other.execution],
    parent: parentExecution,
    child,
    externalSignal: {
      sender: senderExecution,
      receiver: recipient.execution,
      initiatedEventId: initiated.eventId,
    },
  };
}

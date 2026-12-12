import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import { workflowOperations } from 'sempiternal-web';
import type {
  OperationOutput,
  WirePayload,
  WireValue,
  WorkflowExecution,
} from 'sempiternal-web';
import { interpretPayload } from 'sempiternal-web/codecs';
import { approvalContract, projectApproval } from './approval-contract.ts';
import { operationErrorMatches, until } from './environment.ts';
import { fixtureTransport } from './workflow-assertions.ts';

const application = (values: WireValue[]) => ({
  encoding: 'application' as const,
  values,
});

function value(payloads: readonly WirePayload[] | undefined) {
  assert.equal(payloads?.length, 1);
  assert.ok(payloads?.[0]);
  const interpreted = interpretPayload(payloads[0]);
  assert.equal(interpreted.state, 'interpreted');
  assert.ok(interpreted.state === 'interpreted');
  return interpreted.value;
}

function assertFailedUpdate(
  update: OperationOutput<typeof workflowOperations.update>,
  type: string,
) {
  assert.ok(update.stage === 'completed' && update.outcome.type === 'failure');
  const info = update.outcome.failure.info;
  assert.ok(info.type === 'application');
  assert.equal(info.attributes.type, type);
}

export async function verifyApproval(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  prefix: string;
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const { environment, namespace, prefix, workflowBundle } = options;
  const client = environment.client;
  const taskQueue = `${prefix}-approval-tasks`;
  const operations = workflowOperations;
  const messages = approvalContract.messages;
  const createWorker = () =>
    Worker.create({
      connection: environment.nativeConnection,
      namespace,
      taskQueue,
      workflowBundle,
    });
  const transport = fixtureTransport(client, namespace);
  const inspectDecision = async (execution: WorkflowExecution) => {
    const response = await transport.execute(operations.query, {
      execution,
      name: messages.status.name,
      arguments: application(messages.status.input.parse([])),
    });
    return messages.status.output.parse(value(response.result));
  };
  const approvalArguments = messages.decide.input.parse([
    { version: 1, decision: 'approved' },
  ]);
  const update = {
    updateId: randomUUID(),
    name: messages.decide.name,
    arguments: application(approvalArguments),
  };
  const workflowStart = (suffix: string, expiresAt: number) => ({
    namespace,
    taskQueue,
    workflowType: approvalContract.workflowType,
    workflowId: `${prefix}-approval-${suffix}`,
    requestId: randomUUID(),
    executionTimeout: { seconds: '45', nanos: 0 },
    arguments: application([expiresAt]),
  });
  const decisionStart = {
    ...workflowStart('restart', Date.now() + 35_000),
    conflictPolicy: 'fail' as const,
    update,
  };
  const denied = fixtureTransport(
    client,
    namespace,
    operations.updateWithStart.descriptor.id,
  );
  await assert.rejects(
    denied.execute(operations.updateWithStart, decisionStart),
    operationErrorMatches('FORBIDDEN', 'not-dispatched'),
  );
  const firstWorker = await createWorker();
  const accepted = await firstWorker.runUntil(async () => {
    const response = await transport.execute(
      operations.updateWithStart,
      decisionStart,
    );
    assert.equal(response.start.disposition, 'started');
    assert.equal(response.update.stage, 'accepted');
    assert.equal('outcome' in response.update, false);
    const execution = response.update.execution;
    assert.deepEqual(execution, response.start.execution);
    const reused = await transport.execute(operations.updateWithStart, {
      ...decisionStart,
      requestId: randomUUID(),
      conflictPolicy: 'use-existing',
    });
    assert.equal(reused.start.disposition, 'reused');
    assert.deepEqual(reused.start.execution, execution);
    assert.equal(reused.update.updateId, response.update.updateId);
    const observations = await inspectDecision(execution);
    assert.deepEqual(observations, {
      version: 1,
      pending: true,
    });
    const receivedAt = Date.now();
    assert.deepEqual(
      projectApproval({
        requested: execution,
        resolved: execution,
        evidence: [{ origin: 'application-query', execution, receivedAt }],
        observations,
      }),
      [{ data: { ...observations, receivedAt }, sources: [execution] }],
    );

    const duplicate = await transport.execute(operations.update, {
      ...update,
      execution,
      arguments: application(
        messages.decide.input.parse([{ version: 1, decision: 'rejected' }]),
      ),
    });
    assert.equal(duplicate.updateId, response.update.updateId);
    assert.equal(duplicate.stage, 'accepted');
    assert.equal('outcome' in duplicate, false);

    const conflict = await transport.execute(operations.update, {
      ...update,
      execution,
      updateId: randomUUID(),
    });
    assertFailedUpdate(conflict, 'DecisionConflict');
    const malformed = await transport.execute(operations.update, {
      ...update,
      execution,
      updateId: randomUUID(),
      arguments: application([{ version: 0, decision: 'approved' }]),
    });
    assertFailedUpdate(malformed, 'InvalidDecision');
    return response.update;
  });
  assert.equal(firstWorker.getStatus().runState, 'STOPPED');

  const reconnect = fixtureTransport(
    new Client({ connection: client.connection, namespace }),
    namespace,
  );
  const target = { execution: accepted.execution, updateId: accepted.updateId };
  const stopped = await reconnect.execute(operations.pollUpdate, target);
  assert.equal(stopped.stage, 'accepted');
  assert.equal('outcome' in stopped, false);
  assert.equal(
    (
      await reconnect.execute(operations.signal, {
        execution: accepted.execution,
        requestId: randomUUID(),
        name: messages.release.name,
        arguments: application(messages.release.input.parse([])),
      })
    ).outcome,
    'accepted',
  );
  const beforeReplacement = await reconnect.execute(
    operations.pollUpdate,
    target,
  );
  assert.equal(beforeReplacement.stage, 'accepted');
  const replacement = await createWorker();
  return replacement.runUntil(async () => {
    const completed = await until(
      'accepted approval completes after Worker restart',
      (signal) =>
        reconnect.execute(
          operations.pollUpdate,
          { ...target, waitFor: 'completed' },
          { signal },
        ),
      (update) => update.stage === 'completed',
    );
    assert.ok(
      completed.stage === 'completed' && completed.outcome.type === 'success',
    );
    assert.equal(
      messages.decide.output.parse(value(completed.outcome.payloads)),
      'approved',
    );
    const workflow = client.workflow.getHandle(
      accepted.execution.workflowId,
      accepted.execution.runId,
    );
    assert.equal(
      await workflow.getUpdateHandle(accepted.updateId).result(),
      'approved',
    );
    assert.equal(await workflow.result(), 'approved');
    // Temporal deduplicates by Update ID alone. A resend to the closed Run
    // returns the stored outcome even though its decision differs.
    const resent = await transport.execute(operations.update, {
      ...update,
      execution: accepted.execution,
      arguments: application(
        messages.decide.input.parse([{ version: 1, decision: 'rejected' }]),
      ),
    });
    assert.equal(resent.updateId, accepted.updateId);
    assert.ok(
      resent.stage === 'completed' && resent.outcome.type === 'success',
    );
    assert.equal(
      messages.decide.output.parse(value(resent.outcome.payloads)),
      'approved',
    );
    const history = await workflow.fetchHistory();
    const event = proto.temporal.api.enums.v1.EventType;
    const acceptedEvents = history.events?.filter(
      (item) =>
        item.eventType === event.EVENT_TYPE_WORKFLOW_EXECUTION_UPDATE_ACCEPTED,
    );
    assert.equal(acceptedEvents?.length, 1);
    assert.equal(
      acceptedEvents?.[0]?.workflowExecutionUpdateAcceptedEventAttributes
        ?.acceptedRequest?.meta?.updateId,
      accepted.updateId,
    );
    assert.equal(
      history.events?.filter(
        (item) =>
          item.eventType ===
          event.EVENT_TYPE_WORKFLOW_EXECUTION_UPDATE_COMPLETED,
      ).length,
      1,
    );

    const expired = (
      await transport.execute(operations.start, workflowStart('expired', 0))
    ).execution;
    assertFailedUpdate(
      await transport.execute(operations.update, {
        ...update,
        updateId: randomUUID(),
        execution: expired,
      }),
      'ExpiredDecision',
    );
    assert.deepEqual(await inspectDecision(expired), {
      version: 1,
      pending: false,
    });
    await client.workflow
      .getHandle(expired.workflowId, expired.runId)
      .terminate();

    const withdrawn = (
      await transport.execute(
        operations.start,
        workflowStart('withdrawn', Date.now() + 35_000),
      )
    ).execution;
    const pending = await transport.execute(operations.update, {
      ...update,
      updateId: randomUUID(),
      execution: withdrawn,
    });
    assert.equal(pending.stage, 'accepted');
    await transport.execute(operations.signal, {
      execution: withdrawn,
      requestId: randomUUID(),
      name: messages.withdraw.name,
      arguments: application(messages.withdraw.input.parse([])),
    });
    const failed = await until(
      'accepted decision fails in its handler',
      (signal) =>
        reconnect.execute(
          operations.pollUpdate,
          {
            execution: withdrawn,
            updateId: pending.updateId,
            waitFor: 'completed',
          },
          { signal },
        ),
      (update) => update.stage === 'completed',
    );
    assertFailedUpdate(failed, 'DecisionWithdrawn');
    const withdrawnWorkflow = client.workflow.getHandle(
      withdrawn.workflowId,
      withdrawn.runId,
    );
    assert.equal(await withdrawnWorkflow.result(), 'withdrawn');
    const withdrawnHistory = await withdrawnWorkflow.fetchHistory();
    assert.equal(
      withdrawnHistory.events?.find(
        (item) =>
          item.eventType ===
          event.EVENT_TYPE_WORKFLOW_EXECUTION_UPDATE_COMPLETED,
      )?.workflowExecutionUpdateCompletedEventAttributes?.outcome?.failure
        ?.applicationFailureInfo?.type,
      'DecisionWithdrawn',
    );
    // Replay both closed histories against the same bundle: the decision,
    // its Worker restart, and the withdrawn handler failure stay deterministic.
    const replayed = [];
    for (const [workflowId, recorded] of [
      [accepted.execution.workflowId, history],
      [withdrawn.workflowId, withdrawnHistory],
    ] as const) {
      await Worker.runReplayHistory(
        { workflowBundle, replayName: `${prefix}-approval-replay` },
        recorded,
        workflowId,
      );
      replayed.push(workflowId);
    }
    return {
      execution: accepted.execution,
      updateId: completed.updateId,
      expired,
      withdrawn,
      replayed,
      protocolVersion: approvalContract.protocolVersion,
      workerRestarted: true,
    };
  });
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import { WorkflowFailedError } from '@temporalio/client';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  approvalActionDigest,
  approvalFailureTypes,
  approvalMessageNames,
  approvalOperations,
  TemporalOperationError,
  workflowOperations,
} from 'sempiternal-web';
import type {
  ApprovalRequest,
  OperationTransport,
  WorkflowExecution,
} from 'sempiternal-web';
import {
  createHttpHandler,
  createTemporalOperator,
} from 'sempiternal-web/server';
import { createHttpTransport } from 'sempiternal-web/http';

const connectionId = 'fixture';

/** A transport whose authenticated principal is the reviewer. */
function reviewerTransport(
  client: Client,
  namespace: string,
  principal: string,
): OperationTransport {
  const origin = 'http://localhost';
  const context = { connectionId, authorizationKey: randomUUID() };
  const { executor } = createTemporalOperator(client, {
    identity: 'toolkit-fixture',
    approvals: { approvers: (check) => check.principal !== 'outsider' },
  });
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal,
      scope: context,
      authorize: ({ resource }) =>
        'namespace' in resource && resource.namespace === namespace
          ? 'allowed'
          : 'forbidden',
    }),
  });
  return createHttpTransport({
    endpoint: `${origin}/temporal`,
    context,
    headers: () => ({ origin }),
    fetch: (input, init) => handler(new Request(input, init)),
  });
}

const refused =
  (code: string, failureType?: string, outcome?: string) => (error: unknown) =>
    error instanceof TemporalOperationError &&
    error.detail.code === code &&
    (outcome === undefined || error.detail.outcome === outcome) &&
    (failureType === undefined ||
      error.detail.details?.failureType === failureType);

/** Witness the durable approval protocol against a live server and replay its histories. */
export async function verifyApprovalRequests(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  prefix: string;
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const { environment, namespace, prefix, workflowBundle } = options;
  const client = environment.client;
  const taskQueue = `${prefix}-approval-request-tasks`;
  const alice = reviewerTransport(client, namespace, 'alice');
  const bob = reviewerTransport(client, namespace, 'bob');
  const outsider = reviewerTransport(client, namespace, 'outsider');
  const binding = {
    operation: 'deployment.apply',
    target: 'service/api',
    version: '1',
    parameters: { image: 'api:42', replicas: 3 },
  };
  const actionDigest = await approvalActionDigest(binding);
  const revisedDigest = await approvalActionDigest({
    ...binding,
    parameters: { image: 'api:43', replicas: 3 },
  });
  const request = (
    approvalId: string,
    expiresIn = 120_000,
  ): ApprovalRequest => ({
    approvalId,
    revision: 1,
    actionDigest,
    action: {
      operation: binding.operation,
      target: binding.target,
      version: binding.version,
      summary: 'Deploy api:42 with three replicas',
    },
    requestedBy: 'requester',
    expiresAt: Date.now() + expiresIn,
  });
  const start = async (
    approvalId: string,
    expiresIn?: number,
    holdAfterDecision = true,
  ) => {
    const handle = await client.workflow.start('approvalRequestWorkflow', {
      taskQueue,
      workflowId: `${prefix}-${approvalId}`,
      args: [request(approvalId, expiresIn), { holdAfterDecision }],
    });
    const execution: WorkflowExecution = {
      kind: 'workflow-execution',
      connectionId,
      namespace,
      workflowId: handle.workflowId,
      runId: handle.firstExecutionRunId,
    };
    return { handle, execution, approvalId };
  };
  const decide = (
    transport: OperationTransport,
    execution: WorkflowExecution,
    approvalId: string,
    overrides: Partial<{
      revision: number;
      actionDigest: string;
      outcome: 'approved' | 'rejected';
      commandId: string;
      reason: string;
    }> = {},
  ) =>
    transport.execute(approvalOperations.decide, {
      execution,
      approvalId,
      revision: 1,
      actionDigest,
      outcome: 'approved',
      commandId: randomUUID(),
      ...overrides,
    });
  const closed: { workflowId: string; runId: string }[] = [];
  const worker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue,
    workflowBundle,
  });

  const observations = await worker.runUntil(async () => {
    // One decision, exact retries, changed content, a second reviewer and the closed Run.
    const single = await start('single');
    const commandId = randomUUID();
    const first = await decide(alice, single.execution, single.approvalId, {
      commandId,
      reason: 'Looks right',
    });
    assert.equal(first.receipt.reviewer, 'alice');
    assert.equal(first.receipt.outcome, 'approved');
    assert.equal(first.updateId, `${commandId}.${first.receipt.commandDigest}`);
    const retry = await decide(alice, single.execution, single.approvalId, {
      commandId,
      reason: 'Looks right',
    });
    assert.deepEqual(retry, first);
    await assert.rejects(
      decide(alice, single.execution, single.approvalId, {
        commandId,
        outcome: 'rejected',
      }),
      refused('CONFLICT', approvalFailureTypes.commandConflict, 'rejected'),
    );
    await assert.rejects(
      decide(bob, single.execution, single.approvalId),
      refused('CONFLICT', approvalFailureTypes.decisionConflict),
    );
    const settled =
      (await single.handle.signal('finishApproval'),
      await single.handle.result());
    assert.equal(settled.status, 'decided');
    closed.push({
      workflowId: single.handle.workflowId,
      runId: single.execution.runId,
    });
    assert.deepEqual(
      await decide(alice, single.execution, single.approvalId, {
        commandId,
        reason: 'Looks right',
      }),
      first,
    );
    await assert.rejects(
      decide(alice, single.execution, single.approvalId, {
        commandId,
        outcome: 'rejected',
      }),
      refused('CONFLICT', approvalFailureTypes.commandConflict),
    );
    await assert.rejects(
      decide(bob, single.execution, single.approvalId),
      refused('CONFLICT', approvalFailureTypes.decisionConflict),
    );
    const inspection = await alice.execute(approvalOperations.inspect, {
      execution: single.execution,
    });
    assert.ok(inspection.historyComplete);
    assert.ok(inspection.state.state === 'available');
    assert.equal(inspection.state.value.status, 'decided');
    assert.equal(inspection.state.value.decision?.reviewer, 'alice');
    const accepted = inspection.audit.filter(
      (entry) => entry.kind === 'decision-accepted',
    );
    assert.equal(accepted.length, 1);
    assert.ok(accepted[0]?.kind === 'decision-accepted');
    assert.equal(accepted[0].decision?.reviewer, 'alice');
    assert.equal(accepted[0].decision?.reason, 'Looks right');
    assert.ok(
      inspection.audit.some(
        (entry) =>
          entry.kind === 'decision-completed' &&
          entry.receipt?.commandId === commandId,
      ),
    );
    assert.equal(inspection.audit.at(-1)?.kind, 'closed');

    // A Run that closes in the same task that accepts the decision still detects a reused command.
    const closing = await start('closing', undefined, false);
    const closingCommand = randomUUID();
    const closingReceipt = await decide(
      alice,
      closing.execution,
      closing.approvalId,
      {
        commandId: closingCommand,
      },
    );
    assert.equal((await closing.handle.result()).status, 'decided');
    assert.deepEqual(
      await decide(alice, closing.execution, closing.approvalId, {
        commandId: closingCommand,
      }),
      closingReceipt,
    );
    await assert.rejects(
      decide(alice, closing.execution, closing.approvalId, {
        commandId: closingCommand,
        outcome: 'rejected',
      }),
      refused('CONFLICT', approvalFailureTypes.commandConflict),
    );
    await assert.rejects(
      decide(bob, closing.execution, closing.approvalId),
      refused('CONFLICT', approvalFailureTypes.decisionConflict),
    );
    closed.push({
      workflowId: closing.handle.workflowId,
      runId: closing.execution.runId,
    });

    // Two reviewers decide at once: exactly one decision authorizes the action.
    const contested = await start('contested');
    const race = await Promise.allSettled([
      decide(alice, contested.execution, contested.approvalId),
      decide(bob, contested.execution, contested.approvalId, {
        outcome: 'rejected',
      }),
    ]);
    const winners = race.filter((result) => result.status === 'fulfilled');
    const losers = race.filter((result) => result.status === 'rejected');
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.ok(
      refused(
        'CONFLICT',
        approvalFailureTypes.decisionConflict,
      )(losers[0]?.reason),
    );
    const contestedResult =
      (await contested.handle.signal('finishApproval'),
      await contested.handle.result());
    assert.equal(contestedResult.status, 'decided');
    closed.push({
      workflowId: contested.handle.workflowId,
      runId: contested.execution.runId,
    });

    // A revision makes earlier decisions stale and binds the new action digest.
    const revised = await start('revised');
    await revised.handle.signal('reviseApproval', {
      ...request('revised'),
      revision: 2,
      actionDigest: revisedDigest,
    });
    let revisionObserved = false;
    for (let attempt = 0; attempt < 100 && !revisionObserved; attempt++) {
      const current = await alice.execute(approvalOperations.inspect, {
        execution: revised.execution,
      });
      revisionObserved =
        current.state.state === 'available' &&
        current.state.value.revision === 2;
      if (!revisionObserved)
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(revisionObserved);
    await assert.rejects(
      decide(alice, revised.execution, revised.approvalId),
      refused('CONFLICT', approvalFailureTypes.staleRevision),
    );
    await assert.rejects(
      decide(alice, revised.execution, revised.approvalId, { revision: 2 }),
      refused('CONFLICT', approvalFailureTypes.actionMismatch),
    );
    await assert.rejects(
      decide(alice, revised.execution, 'another-approval', {
        revision: 2,
        actionDigest: revisedDigest,
      }),
      refused('CONFLICT', approvalFailureTypes.actionMismatch),
    );
    const revisedDecision = await decide(
      alice,
      revised.execution,
      revised.approvalId,
      {
        revision: 2,
        actionDigest: revisedDigest,
      },
    );
    assert.equal(revisedDecision.receipt.revision, 2);
    assert.equal(
      (await revised.handle.signal('finishApproval'),
      await revised.handle.result()).status,
      'decided',
    );
    closed.push({
      workflowId: revised.handle.workflowId,
      runId: revised.execution.runId,
    });

    // The Workflow owns expiry. A late decision reaches a closed Run.
    const expiring = await start('expiring', 1500);
    const expired = await expiring.handle.result();
    assert.equal(expired.status, 'expired');
    await assert.rejects(
      decide(alice, expiring.execution, expiring.approvalId),
      refused('CONFLICT', approvalFailureTypes.closed),
    );
    closed.push({
      workflowId: expiring.handle.workflowId,
      runId: expiring.execution.runId,
    });

    // Application withdrawal and native cancellation both close the open request.
    const withdrawn = await start('withdrawn');
    await withdrawn.handle.signal(
      'withdrawApproval',
      'Superseded by a new plan',
    );
    const withdrawal = await withdrawn.handle.result();
    assert.equal(withdrawal.status, 'canceled');
    assert.ok(withdrawal.status === 'canceled');
    assert.equal(withdrawal.reason, 'Superseded by a new plan');
    assert.equal(withdrawal.workflowCancellation, false);
    closed.push({
      workflowId: withdrawn.handle.workflowId,
      runId: withdrawn.execution.runId,
    });

    const canceled = await start('canceled');
    await canceled.handle.cancel();
    await assert.rejects(
      canceled.handle.result(),
      (error) => error instanceof WorkflowFailedError,
    );
    assert.equal((await canceled.handle.describe()).status.name, 'CANCELLED');
    await assert.rejects(
      decide(alice, canceled.execution, canceled.approvalId),
      refused('CONFLICT', approvalFailureTypes.closed),
    );
    const canceledInspection = await alice.execute(approvalOperations.inspect, {
      execution: canceled.execution,
    });
    assert.ok(
      canceledInspection.audit.some(
        (entry) => entry.kind === 'cancellation-requested',
      ),
    );
    closed.push({
      workflowId: canceled.handle.workflowId,
      runId: canceled.execution.runId,
    });

    // Host policy and command binding are enforced before and at the Workflow.
    const guarded = await start('guarded');
    await assert.rejects(
      decide(outsider, guarded.execution, guarded.approvalId),
      refused('FORBIDDEN', undefined, 'not-dispatched'),
    );
    const unbound = await alice.execute(workflowOperations.update, {
      execution: guarded.execution,
      updateId: `${randomUUID()}.${'0'.repeat(64)}`,
      name: approvalMessageNames.decide,
      arguments: {
        encoding: 'application',
        values: [
          {
            approvalId: guarded.approvalId,
            revision: 1,
            actionDigest,
            outcome: 'approved',
            commandId: 'forged',
            commandDigest: '1'.repeat(64),
            reviewer: 'mallory',
          },
        ],
      },
      waitFor: 'completed',
    });
    assert.ok(
      unbound.stage === 'completed' &&
        unbound.outcome.type === 'failure' &&
        unbound.outcome.failure.info.type === 'application' &&
        unbound.outcome.failure.info.attributes.type ===
          approvalFailureTypes.unbound,
    );
    await guarded.handle.signal('withdrawApproval', 'Fixture cleanup');
    await guarded.handle.result();
    closed.push({
      workflowId: guarded.handle.workflowId,
      runId: guarded.execution.runId,
    });

    return { decided: first.receipt, contested: winners.length };
  });

  // Every closed approval History replays against the same Workflow bundle.
  for (const { workflowId, runId } of closed) {
    const history = await client.workflow
      .getHandle(workflowId, runId)
      .fetchHistory();
    await Worker.runReplayHistory(
      { workflowBundle, replayName: `${prefix}-approval-request-replay` },
      history,
      workflowId,
    );
  }
  return {
    ...observations,
    replayed: closed.map(({ workflowId }) => workflowId),
  };
}

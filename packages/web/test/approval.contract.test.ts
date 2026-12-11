import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  approvalCommandDigest,
  approvalFailureTypes,
  approvalMessageNames,
  approvalOperations,
  approvalUpdateId,
} from '../src/approval.js';
import type { ApprovalDecision } from '../src/approval.js';
import { TemporalOperationError } from '../src/protocol.js';
import { workflowOperations } from '../src/workflow.js';
import { installApprovalOperations } from '../src/server/approval.js';
import type { ApprovalOperationOptions } from '../src/server/approval.js';
import type { RequestContext } from '../src/server/authorization.js';
import {
  createOperationExecutor,
  installOperation,
} from '../src/server/execute.js';
import type {
  InstalledOperation,
  OperationExecutor,
} from '../src/server/execute.js';

const scope = { connectionId: 'local', authorizationKey: 'approval-test' };
const execution = {
  kind: 'workflow-execution' as const,
  connectionId: scope.connectionId,
  namespace: 'default',
  workflowId: 'approval',
  runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
};
const actionDigest = 'c'.repeat(64);
const request = (principal: string): RequestContext => ({
  principal,
  scope,
  authorize: () => 'allowed',
});
const payload = (value: unknown) => ({
  metadata: { encoding: Buffer.from('json/plain').toString('base64') },
  data: Buffer.from(JSON.stringify(value)).toString('base64'),
});
const decideInput = {
  execution,
  approvalId: 'approval-1',
  revision: 1,
  actionDigest,
  outcome: 'approved' as const,
  commandId: 'command-1',
};

type UpdateCall = { updateId: string; decision: ApprovalDecision };

function harness(
  update: (call: UpdateCall) => unknown,
  options: {
    approvals?: ApprovalOperationOptions;
    history?: unknown[];
    query?: unknown;
  } = {},
) {
  const calls: UpdateCall[] = [];
  let executor: OperationExecutor | undefined;
  const operations: InstalledOperation[] = [
    installOperation(workflowOperations.update, async (input, context) => {
      context.markDispatched();
      assert.equal(input.name, approvalMessageNames.decide);
      assert.equal(input.waitFor, 'completed');
      assert.ok(input.arguments.encoding === 'application');
      const call = {
        updateId: input.updateId,
        decision: input.arguments.values[0] as ApprovalDecision,
      };
      calls.push(call);
      return update(call) as never;
    }),
    installOperation(workflowOperations.history, async () => ({
      execution,
      source: 'history' as const,
      entries: (options.history ?? []) as never,
    })),
    installOperation(workflowOperations.query, async (input) => {
      assert.equal(input.name, approvalMessageNames.state);
      return { result: [payload(options.query)], observation: {} };
    }),
    ...installApprovalOperations(
      (...arguments_) => executor!.execute(...arguments_),
      options.approvals,
    ),
  ];
  executor = createOperationExecutor(operations);
  return {
    calls,
    execute: (id: string, input: unknown, principal = 'alice') =>
      executor!.execute(id, input, scope, request(principal)),
  };
}

const completed = (call: UpdateCall) => ({
  execution,
  updateId: call.updateId,
  observation: {},
  stage: 'completed' as const,
  outcome: {
    type: 'success' as const,
    payloads: [payload({ ...call.decision, decidedAt: 1_000 })],
  },
});

test('approval.decide stamps the authenticated reviewer and binds the Update ID to the content', async () => {
  const { calls, execute } = harness(completed);
  const result = await execute(approvalOperations.decide.descriptor.id, {
    ...decideInput,
    reason: 'Looks right',
  });
  assert.ok(result.ok);
  const [call] = calls;
  assert.ok(call);
  assert.equal(call.decision.reviewer, 'alice');
  const digest = await approvalCommandDigest({
    approvalId: 'approval-1',
    revision: 1,
    actionDigest,
    outcome: 'approved',
    reviewer: 'alice',
    reason: 'Looks right',
  });
  assert.equal(call.decision.commandDigest, digest);
  assert.equal(call.updateId, approvalUpdateId('command-1', digest));
  const data = approvalOperations.decide.output.parse(result.data);
  assert.equal(data.receipt.reviewer, 'alice');
  assert.equal(data.updateId, call.updateId);

  // The same command from another reviewer is different content under the same command ID.
  await execute(approvalOperations.decide.descriptor.id, decideInput, 'bob');
  assert.notEqual(calls[1]?.updateId, call.updateId);
  assert.ok(calls[1]?.updateId.startsWith('command-1.'));
});

test('approval.decide refuses a principal the approver policy rejects without dispatch', async () => {
  const { calls, execute } = harness(completed, {
    approvals: { approvers: ({ principal }) => principal === 'alice' },
  });
  const result = await execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
    'mallory',
  );
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'FORBIDDEN');
  assert.equal(result.error.outcome, 'not-dispatched');
  assert.equal(calls.length, 0);
});

test('approval.decide reports Workflow refusals with their stable failure type', async () => {
  const { execute } = harness((call) => ({
    execution,
    updateId: call.updateId,
    observation: {},
    stage: 'completed' as const,
    outcome: {
      type: 'failure' as const,
      failure: {
        message: 'A decision already settled this approval',
        info: {
          type: 'application',
          attributes: {
            type: approvalFailureTypes.decisionConflict,
            nonRetryable: true,
          },
        },
      },
    },
  }));
  const result = await execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
  );
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'CONFLICT');
  assert.equal(result.error.outcome, 'rejected');
  assert.equal(
    result.error.details?.failureType,
    approvalFailureTypes.decisionConflict,
  );
});

test('approval.decide reads the closed Run to tell a reused command from a closed approval', async () => {
  const closedRun = () => {
    throw new TemporalOperationError({
      code: 'NOT_FOUND',
      operationId: workflowOperations.update.descriptor.id,
      message: 'workflow execution already completed',
      retry: 'do-not-retry',
      outcome: 'rejected',
    });
  };
  const recorded = approvalUpdateId('command-1', 'b'.repeat(64));
  const accepted = {
    eventId: '9',
    eventType: 41,
    metadata: {},
    type: 'workflow-execution-update-accepted',
    attributes: {
      acceptedRequest: {
        meta: { updateId: recorded },
        input: { name: approvalMessageNames.decide, args: { payloads: [] } },
      },
    },
  };
  const reused = await harness(closedRun, { history: [accepted] }).execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
  );
  assert.ok(!reused.ok);
  assert.equal(
    reused.error.details?.failureType,
    approvalFailureTypes.commandConflict,
  );

  const fresh = await harness(closedRun, { history: [accepted] }).execute(
    approvalOperations.decide.descriptor.id,
    { ...decideInput, commandId: 'command-2' },
  );
  assert.ok(!fresh.ok);
  assert.equal(fresh.error.details?.failureType, approvalFailureTypes.closed);
});

test('approval.decide answers an exact retry on a closed Run from its History', async () => {
  const closedRun = () => {
    throw new TemporalOperationError({
      code: 'NOT_FOUND',
      operationId: workflowOperations.update.descriptor.id,
      message: 'workflow execution already completed',
      retry: 'do-not-retry',
      outcome: 'rejected',
    });
  };
  const decisionFor = async (commandId: string, reviewer: string) => {
    const content = {
      approvalId: decideInput.approvalId,
      revision: decideInput.revision,
      actionDigest,
      outcome: decideInput.outcome,
      reviewer,
    };
    const commandDigest = await approvalCommandDigest(content);
    return {
      updateId: approvalUpdateId(commandId, commandDigest),
      decision: { ...content, commandId, commandDigest },
    };
  };
  const decided = (updateId: string, decision: ApprovalDecision) => [
    {
      eventId: '9',
      eventType: 41,
      metadata: {},
      type: 'workflow-execution-update-accepted',
      attributes: {
        acceptedRequest: {
          meta: { updateId },
          input: {
            name: approvalMessageNames.decide,
            args: { payloads: [payload(decision)] },
          },
        },
      },
    },
    {
      eventId: '10',
      eventType: 43,
      metadata: {},
      type: 'workflow-execution-update-completed',
      attributes: {
        meta: { updateId },
        outcome: {
          success: { payloads: [payload({ ...decision, decidedAt: 1_000 })] },
        },
      },
    },
  ];
  const alice = await decisionFor('command-1', 'alice');
  const retry = await harness(closedRun, {
    history: decided(alice.updateId, alice.decision),
  }).execute(approvalOperations.decide.descriptor.id, decideInput);
  assert.ok(retry.ok);
  const data = approvalOperations.decide.output.parse(retry.data);
  assert.equal(data.updateId, alice.updateId);
  assert.equal(data.receipt.decidedAt, 1_000);

  // Another reviewer reaching the closed Run learns the approval was already decided.
  const late = await harness(closedRun, {
    history: decided(alice.updateId, alice.decision),
  }).execute(
    approvalOperations.decide.descriptor.id,
    { ...decideInput, commandId: 'command-2' },
    'bob',
  );
  assert.ok(!late.ok);
  assert.equal(
    late.error.details?.failureType,
    approvalFailureTypes.decisionConflict,
  );
});

test('approval.decide refuses a request without a reviewer before dispatch', async () => {
  const { calls, execute } = harness(completed);
  const result = await execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
    '',
  );
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'UNAUTHENTICATED');
  assert.equal(result.error.outcome, 'not-dispatched');
  assert.equal(calls.length, 0);
});

test('approval.inspect combines the state Query with the History audit', async () => {
  const state = {
    approvalId: 'approval-1',
    revision: 1,
    actionDigest,
    action: {
      operation: 'deployment.apply',
      target: 'service/api',
      version: '1',
    },
    expiresAt: 2_000,
    protocolVersion: '1',
    status: 'open',
  };
  const { execute } = harness(completed, {
    query: state,
    history: [
      {
        eventId: '1',
        eventType: 1,
        metadata: {},
        type: 'workflow-execution-started',
        attributes: {},
      },
    ],
  });
  const result = await execute(approvalOperations.inspect.descriptor.id, {
    execution,
  });
  assert.ok(result.ok);
  const inspection = approvalOperations.inspect.output.parse(result.data);
  assert.ok(inspection.state.state === 'available');
  assert.equal(inspection.state.value.status, 'open');
  assert.equal(inspection.historyComplete, true);
  assert.deepEqual(
    inspection.audit.map((entry) => entry.kind),
    ['requested'],
  );
});

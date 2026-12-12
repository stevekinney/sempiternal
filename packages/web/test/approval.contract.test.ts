import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { DataConverter, PayloadCodec } from '@temporalio/common';
import proto from '@temporalio/proto';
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
import type { OperationError } from '../src/protocol.js';
import { workflowOperations } from '../src/workflow.js';
import { installApprovalOperations } from '../src/server/approval.js';
import type { ApprovalOperationOptions } from '../src/server/approval.js';
import type { RequestContext } from '../src/server/authorization.js';
import { normalizePayload } from '../src/server/data-converter.js';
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
    dataConverter?: DataConverter;
    history?: unknown[];
    query?: unknown;
    queryPayloads?: unknown[];
    historyFails?: OperationError['code'];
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
    installOperation(workflowOperations.history, async () => {
      if (options.historyFails)
        throw new TemporalOperationError({
          code: options.historyFails,
          operationId: workflowOperations.history.descriptor.id,
          message: 'History could not be read',
          retry: 'safe-to-retry',
          outcome: 'not-dispatched',
        });
      return {
        execution,
        source: 'history' as const,
        entries: (options.history ?? []) as never,
      };
    }),
    installOperation(workflowOperations.query, async (input) => {
      assert.equal(input.name, approvalMessageNames.state);
      return {
        result: (options.queryPayloads ?? [payload(options.query)]) as never,
        observation: {},
      };
    }),
    ...installApprovalOperations(
      (...arguments_) => executor!.execute(...arguments_),
      { ...options.approvals, dataConverter: options.dataConverter },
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

test('approval.decide reports an unknown outcome when a recorded receipt cannot be read', async () => {
  const closedRun = () => {
    throw new TemporalOperationError({
      code: 'NOT_FOUND',
      operationId: workflowOperations.update.descriptor.id,
      message: 'workflow execution already completed',
      retry: 'do-not-retry',
      outcome: 'rejected',
    });
  };
  const content = {
    approvalId: decideInput.approvalId,
    revision: decideInput.revision,
    actionDigest,
    outcome: decideInput.outcome,
    reviewer: 'alice',
  };
  const updateId = approvalUpdateId(
    'command-1',
    await approvalCommandDigest(content),
  );
  const unreadable = {
    metadata: { encoding: Buffer.from('binary/unknown').toString('base64') },
    data: Buffer.from('opaque').toString('base64'),
  };
  const result = await harness(closedRun, {
    history: [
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
              args: { payloads: [unreadable] },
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
          outcome: { success: { payloads: [unreadable] } },
        },
      },
    ],
  }).execute(approvalOperations.decide.descriptor.id, decideInput);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'UNKNOWN_OUTCOME');
  assert.equal(result.error.outcome, 'unknown');
  assert.equal(result.error.retry, 'reconcile-first');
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

const { Payload } = proto.temporal.api.common.v1;
const wrapped = new TextEncoder().encode('binary/approval-test-codec');
const testCodec: PayloadCodec = {
  async encode(payloads) {
    return payloads.map((inner) => ({
      metadata: { encoding: wrapped },
      data: Payload.encode(inner).finish(),
    }));
  },
  async decode(payloads) {
    return payloads.map((outer) =>
      Payload.decode(outer.data ?? new Uint8Array()),
    );
  },
};
const encoded = async (value: unknown) => {
  const [outer] = await testCodec.encode([Payload.fromObject(payload(value))]);
  assert.ok(outer);
  return normalizePayload(outer);
};

test('approval operations decode responses and History through the configured codec', async () => {
  const dataConverter: DataConverter = { payloadCodecs: [testCodec] };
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
    status: 'decided',
  };
  let recorded: { updateId: string; decision: ApprovalDecision } | undefined;
  let receiptPayload: unknown;
  const { execute } = harness(
    async (call) => {
      recorded = call;
      receiptPayload = await encoded({ ...call.decision, decidedAt: 1_000 });
      return {
        execution,
        updateId: call.updateId,
        observation: {},
        stage: 'completed' as const,
        outcome: { type: 'success' as const, payloads: [receiptPayload] },
      };
    },
    { dataConverter },
  );
  const decided = await execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
  );
  assert.ok(decided.ok, JSON.stringify(decided));
  assert.equal(
    approvalOperations.decide.output.parse(decided.data).receipt.decidedAt,
    1_000,
  );

  // Inspect decodes the state Query and the recorded decision from History.
  assert.ok(recorded);
  const history = [
    {
      eventId: '9',
      eventType: 41,
      metadata: {},
      type: 'workflow-execution-update-accepted',
      attributes: {
        acceptedRequest: {
          meta: { updateId: recorded.updateId },
          input: {
            name: approvalMessageNames.decide,
            args: { payloads: [await encoded(recorded.decision)] },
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
        meta: { updateId: recorded.updateId },
        outcome: { success: { payloads: [receiptPayload] } },
      },
    },
  ];
  const { execute: inspect } = harness(completed, {
    dataConverter,
    history,
    queryPayloads: [await encoded(state)],
  });
  const inspection = await inspect(approvalOperations.inspect.descriptor.id, {
    execution,
  });
  assert.ok(inspection.ok);
  const data = approvalOperations.inspect.output.parse(inspection.data);
  assert.ok(data.state.state === 'available');
  assert.equal(data.state.value.status, 'decided');
  const accepted = data.audit.find(
    (entry) => entry.kind === 'decision-accepted',
  );
  assert.ok(accepted?.kind === 'decision-accepted');
  assert.equal(accepted.decision?.reviewer, 'alice');
  const completedEntry = data.audit.find(
    (entry) => entry.kind === 'decision-completed',
  );
  assert.ok(completedEntry?.kind === 'decision-completed');
  assert.equal(completedEntry.receipt?.decidedAt, 1_000);
});

test('approval operations pass the Workflow context to the payload converter', async () => {
  const dataConverter: DataConverter = {
    payloadConverterPath: fileURLToPath(
      new URL('./fixtures/context-payload-converter.ts', import.meta.url),
    ),
  };
  const result = await harness(completed, { dataConverter }).execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
  );
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(
    approvalOperations.decide.output.parse(result.data).receipt.reviewer,
    'alice',
  );
});

test('approval.decide treats a closed Run with unreadable History as an unknown outcome', async () => {
  const closedRun = () => {
    throw new TemporalOperationError({
      code: 'NOT_FOUND',
      operationId: workflowOperations.update.descriptor.id,
      message: 'workflow execution already completed',
      retry: 'do-not-retry',
      outcome: 'rejected',
    });
  };
  const unreadable = await harness(closedRun, {
    historyFails: 'UNAVAILABLE',
  }).execute(approvalOperations.decide.descriptor.id, decideInput);
  assert.ok(!unreadable.ok);
  assert.equal(unreadable.error.code, 'UNKNOWN_OUTCOME');
  assert.equal(unreadable.error.retry, 'reconcile-first');

  // A Run that does not exist keeps the original refusal.
  const missing = await harness(closedRun, {
    historyFails: 'NOT_FOUND',
  }).execute(approvalOperations.decide.descriptor.id, decideInput);
  assert.ok(!missing.ok);
  assert.equal(missing.error.code, 'NOT_FOUND');
});

const splitting = new TextEncoder().encode('binary/approval-split');
const splittingCodec: PayloadCodec = {
  async encode(payloads) {
    return payloads.flatMap((inner) => {
      const bytes = Payload.encode(inner).finish();
      const middle = Math.ceil(bytes.length / 2);
      return [bytes.slice(0, middle), bytes.slice(middle)].map((data) => ({
        metadata: { encoding: splitting },
        data,
      }));
    });
  },
  async decode(payloads) {
    const decoded = [];
    for (let index = 0; index < payloads.length; index += 2) {
      const first = payloads[index]?.data ?? new Uint8Array();
      const second = payloads[index + 1]?.data ?? new Uint8Array();
      const joined = new Uint8Array(first.length + second.length);
      joined.set(first);
      joined.set(second, first.length);
      decoded.push(Payload.decode(joined));
    }
    return decoded;
  },
};

test('approval operations decode a codec that spreads one value over several payloads', async () => {
  const dataConverter: DataConverter = { payloadCodecs: [splittingCodec] };
  const { execute } = harness(
    async (call) => {
      const wire = await splittingCodec.encode([
        Payload.fromObject(payload({ ...call.decision, decidedAt: 1_000 })),
      ]);
      return {
        execution,
        updateId: call.updateId,
        observation: {},
        stage: 'completed' as const,
        outcome: {
          type: 'success' as const,
          payloads: wire.map((part) => normalizePayload(part)),
        },
      };
    },
    { dataConverter },
  );
  const result = await execute(
    approvalOperations.decide.descriptor.id,
    decideInput,
  );
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(
    approvalOperations.decide.output.parse(result.data).receipt.decidedAt,
    1_000,
  );
});

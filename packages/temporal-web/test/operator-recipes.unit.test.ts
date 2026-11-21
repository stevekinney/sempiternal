import { sealReplayCorpus } from '../src/replay-corpus.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import {
  bytesToBase64,
  operatorRecipes,
  TemporalOperationError,
} from '../src/index.js';
import { createFakeTransport } from '../src/testing.js';

const context = { connectionId: 'fixture', authorizationKey: 'scope' };
const execution = {
  kind: 'workflow-execution',
  connectionId: context.connectionId,
  namespace: 'default',
  workflowId: 'approval',
  runId: '95e43c9c-04fa-450d-85dc-aa56c91243fd',
} as const;
const input = {
  execution,
  updateId: 'decision-1',
  message: {
    kind: 'update',
    name: 'decide',
    input: z.tuple([z.object({ version: z.literal(1) })]),
    output: z.literal('approved'),
  },
  arguments: [{ version: 1 }],
} as const;
const encode = (value: string) =>
  bytesToBase64(new TextEncoder().encode(value));
const completed = {
  execution,
  updateId: input.updateId,
  stage: 'completed',
  outcome: {
    type: 'success',
    payloads: [
      {
        metadata: { encoding: encode('json/plain') },
        data: encode('"approved"'),
      },
    ],
  },
  observation: {},
};

function unknownOutcome(updateId: string) {
  return new TemporalOperationError({
    code: 'UNKNOWN_OUTCOME',
    outcome: 'unknown',
    operationId: 'workflow.update',
    retry: 'reconcile-first',
    correlation: { updateId },
    message: 'The response was lost.',
  });
}

test('typed Update polls the original Run and Update ID without resubmitting after response loss', async () => {
  const transport = createFakeTransport(context, ({ operation }) => {
    if (operation === 'workflow.update') throw unknownOutcome(input.updateId);
    return completed;
  });
  assert.deepEqual(
    await operatorRecipes.runTypedWorkflowUpdate(transport, input),
    {
      execution,
      updateId: input.updateId,
      outcome: { type: 'success', value: 'approved' },
    },
  );
  assert.deepEqual(
    transport.calls.map(({ operation, input }) => ({ operation, input })),
    [
      {
        operation: 'workflow.update',
        input: {
          execution,
          updateId: input.updateId,
          name: 'decide',
          arguments: { encoding: 'application', values: [{ version: 1 }] },
          waitFor: 'accepted',
        },
      },
      {
        operation: 'workflow.poll-update',
        input: { execution, updateId: input.updateId, waitFor: 'completed' },
      },
    ],
  );
});

test('typed Update rejects bad arguments, wrong recovery identities, and invalid result types', async () => {
  const unmatched = unknownOutcome('different');
  const transport = createFakeTransport(context, () => {
    throw unmatched;
  });
  const invalidArguments = {
    ...input,
    message: {
      ...input.message,
      input: z.tuple([z.object({ version: z.number().positive() })]),
    },
    arguments: [{ version: 0 }] as const,
  };
  await assert.rejects(
    operatorRecipes.runTypedWorkflowUpdate(transport, invalidArguments),
    z.ZodError,
  );
  assert.equal(transport.calls.length, 0);
  await assert.rejects(
    operatorRecipes.runTypedWorkflowUpdate(transport, input),
    (error) => error === unmatched,
  );
  assert.equal(transport.calls.length, 1);

  const incorrectResult = createFakeTransport(context, () => completed);
  await assert.rejects(
    operatorRecipes.runTypedWorkflowUpdate(incorrectResult, {
      ...input,
      message: { ...input.message, output: z.literal('rejected') },
    }),
    z.ZodError,
  );
  const incorrectTarget = createFakeTransport(context, () => ({
    ...completed,
    updateId: 'different',
  }));
  await assert.rejects(
    operatorRecipes.runTypedWorkflowUpdate(incorrectTarget, input),
    /different Run or Update ID/,
  );
});

test('an accepted Update can complete with an undefined result', async () => {
  const transport = createFakeTransport(context, ({ operation }) =>
    operation === 'workflow.update'
      ? {
          execution,
          updateId: input.updateId,
          stage: 'accepted',
          observation: {},
        }
      : {
          ...completed,
          outcome: {
            type: 'success',
            payloads: [{ metadata: { encoding: encode('binary/null') } }],
          },
        },
  );
  const result = await operatorRecipes.runTypedWorkflowUpdate(transport, {
    ...input,
    message: { ...input.message, output: z.undefined() },
  });
  assert.deepEqual(result.outcome, { type: 'success', value: undefined });
  assert.deepEqual(
    transport.calls.map(({ operation }) => operation),
    ['workflow.update', 'workflow.poll-update'],
  );
});

test('encoded input inspection retains its locator and encoding when the codec fails', async () => {
  const payload = {
    metadata: { encoding: encode('binary/fixture') },
    data: encode('ciphertext'),
  };
  const history = {
    execution,
    source: 'history',
    entries: [
      {
        eventId: '1',
        type: 'workflow-execution-started',
        eventType: 1,
        metadata: {},
        attributes: { input: { payloads: [payload] } },
      },
    ],
  };
  const fieldPath = [
    'workflowExecutionStartedEventAttributes',
    'input',
    'payloads',
    0,
  ];
  let online = true;
  let denied = false;
  const forbidden = new TemporalOperationError({
    code: 'FORBIDDEN',
    outcome: 'not-dispatched',
    operationId: 'payload.decode',
    retry: 'do-not-retry',
    message: 'The payload is outside scope.',
  });
  const transport = createFakeTransport(context, ({ operation, input }) => {
    if (operation === 'history.page') return history;
    assert.equal(operation, 'payload.decode');
    assert.deepEqual(input, { resource: execution, fieldPath });
    if (denied) throw forbidden;
    if (!online)
      throw new TemporalOperationError({
        code: 'CODEC',
        outcome: 'not-dispatched',
        operationId: 'payload.decode',
        retry: 'do-not-retry',
        message: 'The codec response could not be read.',
      });
    return {
      original: { resource: execution, fieldPath, payload },
      decoded: {
        metadata: { encoding: encode('json/plain') },
        data: encode('"decoded"'),
      },
      provenance: {
        configurationId: 'test',
        mode: 'server-http',
        context: { ...context, namespace: 'default' },
      },
    };
  });
  const input = { execution, inputIndex: 0 };
  const locator = {
    execution,
    eventId: '1',
    inputIndex: 0,
    recordedEncoding: 'binary/fixture',
  };
  assert.deepEqual(
    await operatorRecipes.inspectEncodedWorkflowInput(transport, input),
    {
      ...locator,
      state: 'inspected',
      source: 'codec',
      value: 'decoded',
    },
  );
  online = false;
  assert.deepEqual(
    await operatorRecipes.inspectEncodedWorkflowInput(transport, input),
    {
      ...locator,
      state: 'unavailable',
      code: 'CODEC',
    },
  );
  assert.deepEqual(
    transport.calls.map(({ operation }) => operation),
    ['history.page', 'payload.decode', 'history.page', 'payload.decode'],
  );
  assert.deepEqual(
    await operatorRecipes.inspectEncodedWorkflowInput(transport, {
      ...input,
      inputIndex: 1,
    }),
    {
      execution,
      eventId: '1',
      inputIndex: 1,
      state: 'input-not-recorded',
    },
  );
  denied = true;
  await assert.rejects(
    operatorRecipes.inspectEncodedWorkflowInput(transport, input),
    (error) => error === forbidden,
  );
});

test('replay comparison distinguishes an exact Run divergence from a replay error', async () => {
  const other = { ...execution, runId: 'db1e0454-7b66-43a6-ab59-b8e1295f9309' };
  const metadata = {
    workflowBundle: 'probe',
    dataConverter: 'default',
    sdkVersion: 'fixture',
  };
  const corpus = await sealReplayCorpus({
    version: 1,
    mode: 'replay-corpus',
    selection: {
      kind: 'exact',
      source: 'history',
      connectionId: execution.connectionId,
      namespace: execution.namespace,
    },
    capturedAt: 0,
    entries: [execution, other].map((execution) => ({
      state: 'captured',
      history: {
        version: 1,
        mode: 'encoded',
        execution,
        metadata,
        history: { events: [{ eventId: '1' }] },
      },
    })),
  });
  const baseline = [execution, other].map((execution) => ({
    name: `${execution.workflowId}/${execution.runId}`,
    execution,
    metadata,
    status: 'passed',
  }));
  const candidate = [
    {
      ...baseline[0],
      status: 'nondeterministic',
      message: 'Unexpected timer command.',
    },
    {
      ...baseline[1],
      status: 'replay-error',
      message: 'Worker failed to load.',
    },
  ];
  const input = {
    corpus,
    baselinePreset: 'baseline',
    candidatePreset: 'candidate',
  };
  const transport = createFakeTransport(context, ({ input }) => ({
    version: 1,
    corpusSha256: corpus.sha256,
    results:
      (input as { preset: string }).preset === 'baseline'
        ? baseline
        : candidate,
  }));
  const comparison = await operatorRecipes.compareReplayBundles(
    transport,
    input,
  );
  assert.deepEqual(comparison.runs, [
    {
      execution,
      assessment: 'divergence',
      baseline: { status: 'passed' },
      candidate: {
        status: 'nondeterministic',
        message: 'Unexpected timer command.',
      },
    },
    {
      execution: other,
      assessment: 'inconclusive',
      baseline: { status: 'passed' },
      candidate: { status: 'replay-error', message: 'Worker failed to load.' },
    },
  ]);
  const wrongCorpus = createFakeTransport(context, () => ({
    version: 1,
    corpusSha256: '0'.repeat(64),
    results: baseline,
  }));
  await assert.rejects(
    operatorRecipes.compareReplayBundles(wrongCorpus, input),
    /checksum/,
  );
  const wrongRun = createFakeTransport(context, () => ({
    version: 1,
    corpusSha256: corpus.sha256,
    results: baseline.toReversed(),
  }));
  await assert.rejects(
    operatorRecipes.compareReplayBundles(wrongRun, input),
    /exact Run/,
  );
});

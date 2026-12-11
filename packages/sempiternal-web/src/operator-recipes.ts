import {
  diagnosticRecipeCatalog,
  diagnosticRecipes,
} from './diagnostic-recipes.js';
import { z } from 'zod';
import { interpretPayload, payloadOperations } from './codecs.js';
import { hostOperations } from './host-operations.js';
import { verifyReplayCorpus } from './replay-corpus.js';
import type { ReplayCorpus } from './replay-corpus.js';
import type { ReplayReport } from './replay.js';
import { workflowExplainOperation } from './workflow-explain.js';
import { workflowOperations } from './workflow.js';
import { resetPlanOperations, verifyResetPlan } from './reset-plans.js';
import { referenceKey } from './references.js';
import type { WorkflowExecution } from './references.js';
import type { WorkflowMessageContract } from './message-contracts.js';
import type {
  OperationInput,
  OperationTransport,
  RequestOptions,
} from './operation.js';
import { TemporalOperationError } from './protocol.js';
import type { OperationError } from './protocol.js';
import { payloadSchema } from './wire.js';
import type { WirePayload, WireValue } from './wire.js';

/** Discover the operations used by each built-in, executable recipe. */
export const operatorRecipeCatalog = [
  ...diagnosticRecipeCatalog,
  {
    id: 'diagnoseStuckRun',
    title: 'Diagnose a stuck Workflow run',
    operations: [workflowExplainOperation.descriptor.id],
  },
  {
    id: 'recoverLostStart',
    title: 'Recover a lost start response',
    operations: [
      workflowOperations.describe.descriptor.id,
      workflowOperations.start.descriptor.id,
    ],
  },
  {
    id: 'runTypedWorkflowUpdate',
    title: 'Run a typed Workflow Update and recover its outcome',
    operations: [
      workflowOperations.update.descriptor.id,
      workflowOperations.pollUpdate.descriptor.id,
    ],
  },
  {
    id: 'inspectEncodedWorkflowInput',
    title: 'Inspect a recorded Workflow input through its Codec Server',
    operations: [
      workflowOperations.history.descriptor.id,
      payloadOperations.decode.descriptor.id,
    ],
  },
  {
    id: 'compareReplayBundles',
    title: 'Compare Worker bundles against a frozen replay corpus',
    operations: [hostOperations.historyReplay.descriptor.id],
  },
  {
    id: 'reviewResetPlan',
    title: 'Review a Workflow reset plan',
    operations: [
      resetPlanOperations.discover.descriptor.id,
      resetPlanOperations.prepare.descriptor.id,
    ],
  },
] as const;

type Start = OperationInput<typeof workflowOperations.start>;
type Review = Omit<
  OperationInput<typeof resetPlanOperations.prepare>,
  'workflowTaskFinishEventId' | 'observedCurrentRunId'
>;

const startedInput = z.object({
  input: z.object({ payloads: z.array(payloadSchema).optional() }).optional(),
});
const unavailableCodec = z.enum([
  'CODEC',
  'UNAVAILABLE',
  'UNSUPPORTED',
  'DEADLINE_EXCEEDED',
]);

/** Execute bounded operator recipes using the caller's scoped transport. */
export const operatorRecipes = {
  ...diagnosticRecipes,
  async diagnoseStuckRun(
    transport: OperationTransport,
    execution: WorkflowExecution,
  ) {
    const report = await transport.execute(workflowExplainOperation, {
      execution,
    });
    if (referenceKey(report.execution) !== referenceKey(execution))
      throw new Error('Explain resolved a different Workflow execution.');
    const task = report.blocking.work.find(
      (item) =>
        item.kind === 'workflow-task' &&
        item.state === 'scheduled' &&
        item.eventId &&
        report.events.some(
          ({ eventId, type }) =>
            eventId === item.eventId && type === 'workflow-task-scheduled',
        ),
    );
    const queue = report.taskQueue;
    if (
      report.workflow.status !== 'running' ||
      !task?.eventId ||
      queue.state !== 'observed' ||
      queue.recentPollers.state !== 'reported' ||
      queue.recentPollers.count !== 0
    )
      return { assessment: 'insufficient-evidence' as const, execution };
    return {
      assessment: 'scheduled-task-no-recent-pollers' as const,
      execution,
      eventId: task.eventId,
      taskQueue: queue.name,
      recentPollers: queue.recentPollers.count,
    };
  },

  async recoverLostStart(
    transport: OperationTransport,
    {
      input,
      error,
      receipt,
    }: {
      input: Start;
      error: Pick<OperationError, 'code' | 'retry'>;
      receipt: { requestId: string };
    },
  ) {
    if (
      error.code !== 'UNKNOWN_OUTCOME' ||
      error.retry !== 'reconcile-first' ||
      !receipt.requestId ||
      input.requestId !== receipt.requestId ||
      input.conflictPolicy !== 'fail' ||
      input.reusePolicy !== 'reject-duplicate'
    )
      throw new Error(
        'Recovery requires the original receipt and a start that rejects existing or reused Workflow IDs.',
      );
    const { execution } = await transport.execute(workflowOperations.describe, {
      selector: {
        kind: 'workflow-chain',
        connectionId: transport.context.connectionId,
        namespace: input.namespace,
        workflowId: input.workflowId,
      },
    });
    const recovered = await transport.execute(workflowOperations.start, input);
    if (referenceKey(execution) !== referenceKey(recovered.execution))
      throw new Error(
        'The same start request did not confirm the observed Run ID.',
      );
    return { execution: recovered.execution, requestId: receipt.requestId };
  },

  /** Submit once and read completion on the same Run and Update ID. */
  async runTypedWorkflowUpdate<
    Input extends z.ZodType<readonly WireValue[], readonly unknown[]>,
    Output extends z.ZodType,
  >(
    transport: OperationTransport,
    input: {
      execution: WorkflowExecution;
      updateId: string;
      message: WorkflowMessageContract<Input, Output> & { kind: 'update' };
      arguments: NoInfer<Readonly<z.input<Input>>>;
      decode?: (payloads: readonly WirePayload[]) => unknown | Promise<unknown>;
    },
    options?: RequestOptions,
  ) {
    const { execution, updateId, message } = input;
    const identity = { execution, updateId };
    const submitted = await transport
      .execute(
        workflowOperations.update,
        {
          ...identity,
          name: message.name,
          arguments: {
            encoding: 'application',
            values: [...message.input.parse(input.arguments)],
          },
          waitFor: 'accepted',
        },
        options,
      )
      .catch((error: unknown) => {
        if (
          error instanceof TemporalOperationError &&
          error.detail.operationId ===
            workflowOperations.update.descriptor.id &&
          error.detail.code === 'UNKNOWN_OUTCOME' &&
          error.detail.retry === 'reconcile-first' &&
          error.detail.correlation?.updateId === updateId
        )
          return undefined;
        throw error;
      });
    const checkIdentity = (update: typeof identity) => {
      if (
        referenceKey(update.execution) !== referenceKey(execution) ||
        update.updateId !== updateId
      )
        throw new Error(
          'Update response referenced a different Run or Update ID.',
        );
    };
    if (submitted) checkIdentity(submitted);
    const result =
      submitted?.stage === 'completed'
        ? submitted
        : await transport.execute(
            workflowOperations.pollUpdate,
            { ...identity, waitFor: 'completed' },
            options,
          );
    checkIdentity(result);
    if (result.stage !== 'completed')
      throw new Error(
        'Update has not completed. Poll the same Run and Update ID for its outcome.',
      );
    if (result.outcome.type === 'failure')
      return { ...identity, outcome: result.outcome };
    const { payloads } = result.outcome;
    const value = input.decode
      ? await input.decode(payloads)
      : interpretUpdateResult(payloads);
    return {
      ...identity,
      outcome: { type: 'success' as const, value: message.output.parse(value) },
    };
  },

  /** Inspect a single recorded start input, preserving its locator when decoding fails. */
  async inspectEncodedWorkflowInput(
    transport: OperationTransport,
    {
      execution,
      inputIndex,
    }: { execution: WorkflowExecution; inputIndex: number },
    options?: RequestOptions,
  ) {
    const index = z.number().int().nonnegative().parse(inputIndex);
    const page = await transport.execute(
      workflowOperations.history,
      { execution, pageSize: 1 },
      options,
    );
    if (referenceKey(page.execution) !== referenceKey(execution))
      throw new Error('History resolved a different Workflow execution.');
    const started = page.entries[0];
    if (started?.type !== 'workflow-execution-started')
      throw new Error('The Workflow start Event is unavailable on this Run.');
    const locator = { execution, eventId: started.eventId, inputIndex: index };
    const payload = startedInput.parse(started.attributes).input?.payloads?.[
      index
    ];
    if (!payload) return { ...locator, state: 'input-not-recorded' as const };
    const raw = interpretPayload(payload);
    const evidence = {
      ...locator,
      ...('encoding' in raw &&
        raw.encoding !== undefined && { recordedEncoding: raw.encoding }),
    };
    if (raw.state === 'interpreted')
      return {
        ...evidence,
        state: 'inspected' as const,
        source: 'history' as const,
        value: raw.value,
      };

    const fieldPath = [
      'workflowExecutionStartedEventAttributes',
      'input',
      'payloads',
      index,
    ];
    const decoded = await transport
      .execute(
        payloadOperations.decode,
        { resource: execution, fieldPath },
        options,
      )
      .catch((error: unknown) => {
        const failure =
          error instanceof TemporalOperationError &&
          unavailableCodec.safeParse(error.detail.code);
        if (options?.signal?.aborted || !failure || !failure.success)
          throw error;
        return { code: failure.data };
      });
    if ('code' in decoded)
      return { ...evidence, state: 'unavailable' as const, code: decoded.code };
    if (
      referenceKey(decoded.original.resource) !== referenceKey(execution) ||
      decoded.original.fieldPath.length !== fieldPath.length ||
      fieldPath.some(
        (part, position) => decoded.original.fieldPath[position] !== part,
      )
    )
      throw new Error(
        'The decoder returned a different recorded payload location.',
      );
    const result = interpretPayload(decoded.decoded);
    if (result.state !== 'interpreted')
      return { ...evidence, state: 'uninterpretable' as const };
    return {
      ...evidence,
      state: 'inspected' as const,
      source: 'codec' as const,
      value: result.value,
    };
  },

  /** Distinguish a candidate nondeterminism error from a replay that established no conclusion. */
  async compareReplayBundles(
    transport: OperationTransport,
    {
      corpus,
      baselinePreset,
      candidatePreset,
    }: {
      corpus: ReplayCorpus;
      baselinePreset: string;
      candidatePreset: string;
    },
    options?: RequestOptions,
  ) {
    if (baselinePreset === candidatePreset)
      throw new Error('Choose distinct baseline and candidate replay presets.');
    const verified = await verifyReplayCorpus(corpus);
    const executions = verified.entries.map((entry) => {
      if (entry.state !== 'captured')
        throw new Error('Replay comparison requires a complete corpus.');
      return entry.history.execution;
    });
    async function replay(preset: string) {
      const report = await transport.execute(
        hostOperations.historyReplay,
        { preset },
        options,
      );
      if (report.corpusSha256 !== verified.sha256)
        throw new Error(
          `Replay preset "${preset}" did not report the frozen corpus checksum.`,
        );
      if (report.results.length !== executions.length)
        throw new Error(
          `Replay preset "${preset}" did not report every Run in the corpus.`,
        );
      return executions.map((execution, index) => {
        const result = report.results[index];
        if (
          !result ||
          result.name !== `${execution.workflowId}/${execution.runId}` ||
          ('execution' in result &&
            referenceKey(result.execution) !== referenceKey(execution))
        )
          throw new Error(
            `Replay preset "${preset}" did not report the expected exact Run at position ${index + 1}.`,
          );
        return replayEvidence(result);
      });
    }
    const baseline = await replay(baselinePreset);
    const candidate = await replay(candidatePreset);
    return {
      corpusSha256: verified.sha256,
      runs: executions.map((execution, index) => {
        const before = baseline[index]!;
        const after = candidate[index]!;
        const assessment =
          before.status !== 'passed'
            ? 'inconclusive'
            : after.status === 'nondeterministic'
              ? 'divergence'
              : after.status === 'passed'
                ? 'compatible'
                : 'inconclusive';
        return { execution, assessment, baseline: before, candidate: after };
      }),
    };
  },

  async reviewResetPlan(transport: OperationTransport, input: Review) {
    let cursor: string | undefined;
    for (let count = 0; count < 4; count++) {
      const page = await transport.execute(resetPlanOperations.discover, {
        execution: input.execution,
        pageSize: 100,
        cursor,
      });
      if (referenceKey(page.execution) !== referenceKey(input.execution))
        throw new Error(
          'Reset points resolved a different Workflow execution.',
        );
      const point = page.points.find(
        ({ boundary }) => boundary.type === 'workflow-task-completed',
      );
      if (point) {
        const plan = await transport.execute(resetPlanOperations.prepare, {
          ...input,
          workflowTaskFinishEventId: point.boundary.eventId,
        });
        const verified = await verifyResetPlan(plan);
        if (
          referenceKey(verified.prepared.source) !==
            referenceKey(input.execution) ||
          verified.prepared.boundary.eventId !== point.boundary.eventId
        )
          throw new Error(
            'The reset plan does not match the selected Run and Event ID.',
          );
        return verified;
      }
      if (!page.cursor || page.cursor === cursor) break;
      cursor = page.cursor;
    }
    throw new Error(
      'No completed Workflow Task reset point was found in the bounded sample.',
    );
  },
};

function interpretUpdateResult(payloads: readonly WirePayload[]) {
  if (payloads.length === 0) return undefined;
  const [payload] = payloads;
  if (payloads.length === 1 && payload) {
    const result = interpretPayload(payload);
    if (result.state === 'interpreted')
      return result.encoding === 'binary/null' ? undefined : result.value;
  }
  throw new Error('A decoder is required for this Update result.');
}

function replayEvidence(result: ReplayReport['results'][number]) {
  return {
    status: result.status,
    ...('message' in result && { message: result.message }),
  };
}

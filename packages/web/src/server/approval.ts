import type { DataConverter } from '@temporalio/common';
import {
  decode,
  loadDataConverter,
} from '@temporalio/common/internal/internal-non-workflow';
import proto from '@temporalio/proto';
import type { z } from 'zod';
import {
  approvalCommandDigest,
  approvalDecisionSchema,
  approvalFailureTypes,
  approvalMessageNames,
  approvalOperations,
  approvalReceiptSchema,
  approvalStateSchema,
  approvalUpdateId,
  approvalCommandId,
} from '../approval.js';
import type {
  ApprovalAuditEntry,
  ApprovalDecision,
  ApprovalInspection,
} from '../approval.js';
import type { HistoryEvent } from '../history-events.js';
import type { Operation } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import type { OperationError } from '../protocol.js';
import type { WorkflowExecution } from '../references.js';
import { payloadSchema } from '../wire.js';
import type { WireRecord } from '../wire.js';
import { workflowOperations } from '../workflow.js';
import type { CallContext, OperationExecutor } from './execute.js';
import { installOperation } from './execute.js';

/** What a host's approver policy sees before a decision is dispatched. */
export type ApproverCheck = {
  principal: string;
  execution: WorkflowExecution;
  approvalId: string;
  revision: number;
  outcome: ApprovalDecision['outcome'];
};

export type ApprovalOperationOptions = {
  /**
   * Decide whether an authenticated principal may decide this approval.
   *
   * Operation authorization still applies first. Without a policy, any principal allowed to
   * call `approval.decide` may decide.
   */
  approvers?: (check: ApproverCheck) => boolean | Promise<boolean>;
};

/** Decode the first payload of an approval message to its application value. */
export type ApprovalPayloadDecoder = (
  payloads: unknown,
  execution: Pick<WorkflowExecution, 'namespace' | 'workflowId'>,
) => Promise<unknown>;

const { Payload } = proto.temporal.api.common.v1;

/**
 * Decode approval payloads through the codecs and payload converter the Workers use.
 *
 * An undecodable payload yields `undefined`, which the callers report as an invalid response.
 */
export function createApprovalPayloadDecoder(
  converter?: DataConverter,
): ApprovalPayloadDecoder {
  const loaded = loadDataConverter(converter);
  return async (payloads, { namespace, workflowId }) => {
    if (!Array.isArray(payloads) || payloads.length === 0) return undefined;
    const parsed = payloadSchema.array().safeParse(payloads);
    if (!parsed.success) return undefined;
    const context = { type: 'workflow' as const, namespace, workflowId };
    try {
      // A codec may spread one value over several wire payloads, so decode the whole batch first.
      const [decoded] = await decode(
        loaded.payloadCodecs,
        parsed.data.map((payload) => Payload.fromObject(payload)),
        context,
      );
      return decoded
        ? loaded.payloadConverter.fromPayload(decoded, context)
        : undefined;
    } catch {
      return undefined;
    }
  };
}

const defaultDecoder = createApprovalPayloadDecoder();

const historyPageSize = 100;
const maximumHistoryPages = 20;

function record(value: unknown): WireRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as WireRecord)
    : undefined;
}

function eventMilliseconds(event: HistoryEvent) {
  const seconds = event.eventTime?.seconds;
  if (seconds === undefined) return undefined;
  return (
    Number(seconds) * 1000 + Math.floor((event.eventTime?.nanos ?? 0) / 1e6)
  );
}

function principalOf(event: HistoryEvent) {
  const principal = record(event.metadata.principal);
  return typeof principal?.type === 'string' &&
    typeof principal.name === 'string'
    ? { type: principal.type, name: principal.name }
    : undefined;
}

/** Project approval audit entries from the recorded History of one Run. */
export async function approvalAuditFromHistory(
  events: readonly HistoryEvent[],
  execution: Pick<WorkflowExecution, 'namespace' | 'workflowId'>,
  decodePayload: ApprovalPayloadDecoder = defaultDecoder,
): Promise<ApprovalAuditEntry[]> {
  const entries: ApprovalAuditEntry[] = [];
  const decisions = new Set<string>();
  for (const event of events) {
    const base = { eventId: event.eventId, at: eventMilliseconds(event) };
    switch (event.type) {
      case 'workflow-execution-started':
        entries.push({
          kind: 'requested',
          ...base,
          principal: principalOf(event),
        });
        break;
      case 'workflow-execution-update-accepted': {
        const request = record(event.attributes.acceptedRequest);
        const input = record(request?.input);
        const updateId = record(request?.meta)?.updateId;
        if (
          input?.name !== approvalMessageNames.decide ||
          typeof updateId !== 'string'
        )
          break;
        decisions.add(updateId);
        const decision = approvalDecisionSchema.safeParse(
          await decodePayload(record(input.args)?.payloads, execution),
        );
        entries.push({
          kind: 'decision-accepted',
          ...base,
          updateId,
          decision: decision.success ? decision.data : undefined,
        });
        break;
      }
      case 'workflow-execution-update-completed': {
        const updateId = record(event.attributes.meta)?.updateId;
        if (typeof updateId !== 'string' || !decisions.has(updateId)) break;
        const outcome = record(event.attributes.outcome);
        const receipt = approvalReceiptSchema.safeParse(
          await decodePayload(record(outcome?.success)?.payloads, execution),
        );
        const failureType = record(
          record(outcome?.failure)?.applicationFailureInfo,
        )?.type;
        entries.push({
          kind: 'decision-completed',
          ...base,
          updateId,
          receipt: receipt.success ? receipt.data : undefined,
          failureType:
            typeof failureType === 'string' ? failureType : undefined,
        });
        break;
      }
      case 'workflow-execution-cancel-requested':
        entries.push({
          kind: 'cancellation-requested',
          ...base,
          principal: principalOf(event),
        });
        break;
      case 'workflow-execution-completed':
      case 'workflow-execution-failed':
      case 'workflow-execution-timed-out':
      case 'workflow-execution-canceled':
      case 'workflow-execution-terminated':
      case 'workflow-execution-continued-as-new':
        entries.push({ kind: 'closed', ...base, eventType: event.type });
        break;
    }
  }
  return entries;
}

function refusal(
  failureType: string | undefined,
  message: string,
  outcome: OperationError['outcome'],
) {
  const invalid =
    failureType === approvalFailureTypes.invalid ||
    failureType === approvalFailureTypes.unbound;
  return new TemporalOperationError({
    code: invalid ? 'INVALID_INPUT' : 'CONFLICT',
    operationId: approvalOperations.decide.descriptor.id,
    message,
    retry: 'do-not-retry',
    outcome,
    ...(failureType ? { details: { failureType } } : {}),
  });
}

function nestedFailure(error: OperationError) {
  return new TemporalOperationError({
    ...error,
    operationId: approvalOperations.decide.descriptor.id,
  });
}

/** Install `approval.decide` and `approval.inspect` over the Workflow operations. */
export function installApprovalOperations(
  execute: OperationExecutor['execute'],
  options: ApprovalOperationOptions & { dataConverter?: DataConverter } = {},
) {
  const decodePayload = createApprovalPayloadDecoder(options.dataConverter);
  function nested(context: CallContext) {
    return async <Input extends z.ZodType, Output extends z.ZodType>(
      operation: Operation<Input, Output>,
      input: z.input<Input>,
    ) => {
      const result = await execute(
        operation.descriptor.id,
        input,
        context.request.scope,
        context.request,
        {
          signal: context.signal,
          timeoutMs: Math.max(1, context.deadline - Date.now()),
        },
      );
      return result.ok
        ? { ok: true as const, data: operation.output.parse(result.data) }
        : result;
    };
  }

  async function readHistory(
    run: ReturnType<typeof nested>,
    execution: WorkflowExecution,
  ) {
    const events: HistoryEvent[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maximumHistoryPages; page++) {
      const result = await run(workflowOperations.history, {
        execution,
        pageSize: historyPageSize,
        cursor,
      });
      if (!result.ok) return { events, complete: false, error: result.error };
      events.push(...result.data.entries);
      cursor = result.data.cursor;
      if (!cursor) return { events, complete: true };
    }
    return { events, complete: false };
  }

  const decide = installOperation(
    approvalOperations.decide,
    async (input, context) => {
      const run = nested(context);
      const principal = context.request.principal;
      if (!approvalDecisionSchema.shape.reviewer.safeParse(principal).success)
        throw new TemporalOperationError({
          code: 'UNAUTHENTICATED',
          operationId: approvalOperations.decide.descriptor.id,
          message: 'A decision needs an authenticated reviewer.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      if (
        options.approvers &&
        !(await options.approvers({
          principal,
          execution: input.execution,
          approvalId: input.approvalId,
          revision: input.revision,
          outcome: input.outcome,
        }))
      )
        throw new TemporalOperationError({
          code: 'FORBIDDEN',
          operationId: approvalOperations.decide.descriptor.id,
          message: 'This principal may not decide this approval.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });

      const content = {
        approvalId: input.approvalId,
        revision: input.revision,
        actionDigest: input.actionDigest,
        outcome: input.outcome,
        reviewer: principal,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      };
      const commandDigest = await approvalCommandDigest(content);
      const updateId = approvalUpdateId(input.commandId, commandDigest);
      const decision: ApprovalDecision = {
        ...content,
        commandId: input.commandId,
        commandDigest,
      };
      context.markDispatched();
      const result = await run(workflowOperations.update, {
        execution: input.execution,
        updateId,
        name: approvalMessageNames.decide,
        arguments: { encoding: 'application', values: [decision] },
        waitFor: 'completed',
      });

      if (!result.ok) {
        if (result.error.code !== 'NOT_FOUND')
          throw nestedFailure(result.error);
        // A closed Run refuses an Update ID it has not seen. Answer from its History.
        const history = await readHistory(run, input.execution);
        const audit = await approvalAuditFromHistory(
          history.events,
          input.execution,
          decodePayload,
        );
        const completed = audit.find(
          (entry) =>
            entry.kind === 'decision-completed' && entry.updateId === updateId,
        );
        if (completed?.kind === 'decision-completed' && completed.receipt)
          return { updateId, receipt: completed.receipt };
        if (completed?.kind === 'decision-completed' && completed.failureType)
          throw refusal(
            completed.failureType,
            'The decision was refused',
            'rejected',
          );
        // History holds this exact command, but its outcome could not be read: it may have
        // succeeded, so report an unknown outcome rather than a refusal.
        if (
          completed !== undefined ||
          audit.some(
            (entry) =>
              entry.kind === 'decision-accepted' && entry.updateId === updateId,
          )
        )
          throw new TemporalOperationError({
            code: 'UNKNOWN_OUTCOME',
            operationId: approvalOperations.decide.descriptor.id,
            message:
              'The Run recorded this decision, but its outcome could not be read. Inspect the approval before acting.',
            retry: 'reconcile-first',
            outcome: 'unknown',
            correlation: { commandId: input.commandId, updateId },
          });
        if (
          audit.some(
            (entry) =>
              entry.kind === 'decision-accepted' &&
              entry.updateId !== updateId &&
              approvalCommandId(entry.updateId)?.commandId === input.commandId,
          )
        )
          throw refusal(
            approvalFailureTypes.commandConflict,
            'The command ID was already used with different content',
            'rejected',
          );
        if (
          audit.some(
            (entry) => entry.kind === 'decision-completed' && entry.receipt,
          )
        )
          throw refusal(
            approvalFailureTypes.decisionConflict,
            'Another decision already settled this approval',
            'rejected',
          );
        if (history.complete)
          throw refusal(
            approvalFailureTypes.closed,
            'The approval Run has closed',
            'rejected',
          );
        // A Run that does not exist has no History either: the original refusal stands.
        if (history.error?.code === 'NOT_FOUND')
          throw nestedFailure(result.error);
        // The unread part of History may hold this command's outcome.
        throw new TemporalOperationError({
          code: 'UNKNOWN_OUTCOME',
          operationId: approvalOperations.decide.descriptor.id,
          message:
            'The Run has closed and its History could not be read in full, so this decision may already be recorded. Inspect the approval before acting.',
          retry: 'reconcile-first',
          outcome: 'unknown',
          correlation: { commandId: input.commandId, updateId },
        });
      }

      const update = result.data;
      if (update.stage !== 'completed')
        throw new TemporalOperationError({
          code: 'DEADLINE_EXCEEDED',
          operationId: approvalOperations.decide.descriptor.id,
          message:
            'The decision was not confirmed before the deadline. Retry the same command to read its receipt.',
          retry: 'safe-to-retry',
          outcome: update.stage === 'accepted' ? 'accepted' : 'unknown',
          correlation: { commandId: input.commandId, updateId },
        });
      if (update.outcome.type === 'failure') {
        const info = update.outcome.failure.info;
        const failureType =
          info.type === 'application' ? info.attributes.type : undefined;
        throw refusal(
          failureType,
          update.outcome.failure.message ?? 'The decision was refused',
          'rejected',
        );
      }
      const receipt = approvalReceiptSchema.parse(
        await decodePayload(update.outcome.payloads, input.execution),
      );
      return { updateId, receipt };
    },
  );

  const inspect = installOperation(
    approvalOperations.inspect,
    async ({ execution }, context): Promise<ApprovalInspection> => {
      const run = nested(context);
      const [query, history] = await Promise.all([
        run(workflowOperations.query, {
          execution,
          name: approvalMessageNames.state,
          arguments: { encoding: 'application', values: [] },
        }),
        readHistory(run, execution),
      ]);
      if (!history.complete && history.error && history.events.length === 0)
        throw new TemporalOperationError({
          ...history.error,
          operationId: approvalOperations.inspect.descriptor.id,
        });
      let state: ApprovalInspection['state'];
      if (query.ok) {
        const parsed = approvalStateSchema.safeParse(
          await decodePayload(query.data.result, execution),
        );
        state = parsed.success
          ? { state: 'available', value: parsed.data }
          : {
              state: 'unavailable',
              code: 'INVALID_RESPONSE',
              message: 'The state Query did not answer with approval state.',
            };
      } else
        state = {
          state: 'unavailable',
          code: query.error.code,
          message: query.error.message,
        };
      return {
        execution,
        state,
        audit: await approvalAuditFromHistory(
          history.events,
          execution,
          decodePayload,
        ),
        historyComplete: history.complete,
      };
    },
  );

  return [decide, inspect];
}

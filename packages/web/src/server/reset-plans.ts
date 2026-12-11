import type { z } from 'zod';
import type { Operation } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import { referenceKey } from '../references.js';
import {
  isResetBoundary,
  resetPlanOperations,
  sealResetPlan,
  verifyResetPlan,
} from '../reset-plans.js';
import type { HistoryEvent } from '../workflow.js';
import { workflowOperations } from '../workflow.js';
import { installOperation } from './execute.js';
import type { CallContext, OperationExecutor } from './execute.js';

const header = ({ eventId, eventType, eventTime, type }: HistoryEvent) => ({
  eventId,
  type,
  ...(eventType !== undefined && { eventType }),
  ...(eventTime && { eventTime }),
});

export function installResetPlans(
  execute: OperationExecutor['execute'],
  executeReviewed: OperationExecutor['execute'] = execute,
) {
  async function invoke<Input extends z.ZodType, Output extends z.ZodType>(
    operation: Operation<Input, Output>,
    input: z.input<Input>,
    context: CallContext,
  ) {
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
    if (!result.ok) throw new TemporalOperationError(result.error);
    return operation.output.parse(result.data);
  }
  const operations = resetPlanOperations;
  return [
    installOperation(operations.discover, async (input, context) => {
      const { entries, cursor } = await invoke(
        workflowOperations.history,
        input,
        context,
      );
      return {
        execution: input.execution,
        ...(cursor && { cursor }),
        points: entries.flatMap((event, index) => {
          if (
            event.eventType === undefined ||
            !isResetBoundary(event.eventType)
          )
            return [];
          const previous = entries[index - 1];
          const next = entries[index + 1];
          return [
            {
              boundary: { ...header(event), eventType: event.eventType },
              ...(previous && { previous: header(previous) }),
              ...(next && { next: header(next) }),
            },
          ];
        }),
      };
    }),
    installOperation(operations.prepare, async (input, context) =>
      sealResetPlan(
        await invoke(workflowOperations.prepareReset, input, context),
      ),
    ),
    installOperation(operations.apply, async ({ plan, confirm }, context) => {
      const fail = (
        code: 'CONFLICT' | 'INVALID_INPUT',
        message: string,
      ): never => {
        throw new TemporalOperationError({
          code,
          operationId: operations.apply.descriptor.id,
          message,
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      };
      try {
        await verifyResetPlan(plan);
      } catch {
        fail(
          'INVALID_INPUT',
          'The reset plan is invalid or has been modified.',
        );
      }
      if (confirm !== plan.digest)
        fail('INVALID_INPUT', 'Confirmation must match the reset plan digest.');
      const {
        input,
        boundary,
        source,
        current,
        currentStatusCode,
        observedAt,
      } = plan.prepared;
      const now = Date.now();
      if (
        plan.expiresAt !== observedAt + 5 * 60 * 1000 ||
        observedAt > now ||
        plan.expiresAt <= now
      )
        fail(
          'CONFLICT',
          'The reset plan expired or has an invalid time window.',
        );
      if (
        input.observedCurrentRunId !== current.runId ||
        referenceKey(input.execution) !== referenceKey(source) ||
        input.workflowTaskFinishEventId !== boundary.eventId
      )
        fail(
          'INVALID_INPUT',
          'The reset plan has inconsistent Run IDs or reset boundary.',
        );
      const rechecked = await invoke(
        workflowOperations.prepareReset,
        input,
        context,
      );
      if (
        referenceKey(rechecked.current) !== referenceKey(current) ||
        rechecked.currentStatusCode !== currentStatusCode ||
        rechecked.boundary.eventType !== boundary.eventType
      )
        fail(
          'CONFLICT',
          'The Workflow state changed after the plan was prepared.',
        );
      if (plan.expiresAt <= Date.now())
        fail('CONFLICT', 'The reset plan expired during validation.');
      const result = await executeReviewed(
        workflowOperations.reset.descriptor.id,
        input,
        context.request.scope,
        context.request,
        {
          signal: context.signal,
          timeoutMs: Math.max(1, context.deadline - Date.now()),
        },
      );
      if (!result.ok) throw new TemporalOperationError(result.error);
      return workflowOperations.reset.output.parse(result.data);
    }),
  ];
}

import type { z } from 'zod';
import { reconcileReceiptOperation } from '../operation-recovery.js';
import type { Operation, OperationOutput } from '../operation.js';
import { batchOperations } from '../operations/administration.js';
import { TemporalOperationError } from '../protocol.js';
import { workflowOperations } from '../workflow.js';
import { installOperation } from './execute.js';
import type { OperationExecutor } from './execute.js';

export function installReceiptRecovery(execute: OperationExecutor['execute']) {
  return installOperation(
    reconcileReceiptOperation,
    async (
      { receipt },
      context,
    ): Promise<OperationOutput<typeof reconcileReceiptOperation>> => {
      const read = async <Input extends z.ZodType, Output extends z.ZodType>(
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
        if (!result.ok) throw new TemporalOperationError(result.error);
        return operation.output.parse(result.data);
      };
      try {
        switch (receipt.operation) {
          case 'workflow.start':
            if (!receipt.execution)
              return { state: 'unresolved', reason: 'missing-run-id' };
            if (
              receipt.execution.workflowId !== receipt.workflowId ||
              receipt.execution.namespace !== receipt.namespace
            )
              throw new TemporalOperationError({
                operationId: reconcileReceiptOperation.descriptor.id,
                code: 'INVALID_INPUT',
                message:
                  'The receipt and exact Run must identify the same Workflow.',
                outcome: 'not-dispatched',
                retry: 'do-not-retry',
              });
            return {
              state: 'observed-run',
              workflow: await read(workflowOperations.describe, {
                selector: receipt.execution,
              }),
            };
          case 'workflow.terminate':
          case 'workflow.request-cancellation':
            return {
              state: 'observed-run',
              workflow: await read(workflowOperations.describe, {
                selector: receipt.execution,
              }),
            };
          case 'workflow.update': {
            const update = await read(workflowOperations.pollUpdate, {
              execution: receipt.execution,
              updateId: receipt.updateId,
            });
            return { state: 'observed-update', update };
          }
          case 'batch.start':
          case 'batch.stop':
            return {
              state: 'observed-batch',
              batch: await read(batchOperations.describe, {
                namespace: receipt.namespace,
                jobId: receipt.jobId,
              }),
            };
        }
      } catch (error) {
        if (
          error instanceof TemporalOperationError &&
          error.detail.code === 'NOT_FOUND'
        )
          return { state: 'unresolved', reason: 'not-found' };
        throw error;
      }
    },
  );
}

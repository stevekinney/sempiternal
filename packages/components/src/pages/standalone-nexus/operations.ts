// The gateway operations this page uses, and nothing else.
import { nexusOperations } from 'sempiternal-web';
import type { z } from 'zod';

export const describeOperation = nexusOperations.describe;
export const operationResult = nexusOperations.result;
export const cancelOperation = nexusOperations.cancel;
export const terminateOperation = nexusOperations.terminate;
export const deleteOperation = nexusOperations.delete;

export type OperationDescription = z.output<typeof describeOperation.output>;
export type OperationResult = z.output<typeof operationResult.output>;
export type OperationInfo = OperationDescription['info'];

/** The three actions the page reviews. Each goes through a plan or the host's direct path. */
export const actionOperations = {
  cancel: cancelOperation,
  terminate: terminateOperation,
  delete: deleteOperation,
} as const;
export type OperationAction = keyof typeof actionOperations;

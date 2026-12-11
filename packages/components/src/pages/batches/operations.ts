// The gateway operations this page uses, and nothing else.
import {
  batchOperations,
  inspectWriteReceiptOperation,
  reconcileReceiptOperation,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const listBatches = batchOperations.list;
export const describeBatch = batchOperations.describe;
export const startBatch = batchOperations.start;
export const stopBatch = batchOperations.stop;
export const inspectWrite = inspectWriteReceiptOperation;
export const reconcileWrite = reconcileReceiptOperation;

export type BatchSummary = OperationOutput<
  typeof listBatches
>['entries'][number];
export type BatchDescription = OperationOutput<typeof describeBatch>;
export type StartInput = OperationInput<typeof startBatch>;

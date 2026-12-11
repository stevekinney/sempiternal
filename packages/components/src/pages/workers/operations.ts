// The gateway operations the workers pages use, and nothing else. Changing a worker's configuration
// is not here, because the design draws no control for it.
import {
  workerOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const listWorkers = workerOperations.list;
export const describeWorker = workerOperations.describe;

export type WorkerSummary = OperationOutput<
  typeof listWorkers
>['entries'][number];
export type WorkerDescription = OperationOutput<typeof describeWorker>;
export type ListWorkersInput = OperationInput<typeof listWorkers>;

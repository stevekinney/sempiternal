// The gateway operations the Messages tab uses, and nothing else. A message to a run is a query (a
// read), a signal or an update (commands). Starting a workflow with a message is not built: the
// design draws no control for it.
import {
  applicationManifestOperation,
  inspectWriteReceiptOperation,
  reconcileReceiptOperation,
  workerOperations,
  workflowObservationOperations,
  workflowOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const describeApplication = applicationManifestOperation;
export const readMetadata = workflowObservationOperations.metadata;
export const queryWorkflow = workflowOperations.query;
export const signalWorkflow = workflowOperations.signal;
export const updateWorkflow = workflowOperations.update;
export const readNewestHistory = workflowOperations.reverseHistory;
export const readQueueSection = workerOperations.queueSection;
export const inspectWrite = inspectWriteReceiptOperation;
export const reconcileWrite = reconcileReceiptOperation;

export type MessageArguments = OperationInput<
  typeof signalWorkflow
>['arguments'];
export type MetadataReading = OperationOutput<typeof readMetadata>;
export type QueryReading = OperationOutput<typeof queryWorkflow>;
export type UpdateReading = OperationOutput<typeof updateWorkflow>;
export type ApplicationManifest = OperationOutput<typeof describeApplication>;
export type DeclaredWorkflow = ApplicationManifest['workflows'][number];

// The gateway operations this page uses, and nothing else. Changing a queue's configuration is not
// here, because the design draws no control for it.
import {
  taskQueueDiagnosisOperation,
  taskQueueTelemetryOperation,
  workerFleetOperations,
  workerOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const readSection = workerOperations.queueSection;
export const readPartitions = workerOperations.partitions;
export const listWorkers = workerOperations.list;
export const diagnoseQueue = taskQueueDiagnosisOperation;
export const readTelemetry = taskQueueTelemetryOperation;
export const prepareFleet = workerFleetOperations.prepare;
export const applyFleet = workerFleetOperations.apply;

export type QueueDiagnosis = OperationOutput<typeof diagnoseQueue>;
export type DiagnosisRow = QueueDiagnosis['rows'][number];
export type DiagnosisSample = DiagnosisRow['samples'][number];
export type DiagnosisFinding = DiagnosisRow['findings'][number];
export type DiagnosisInput = OperationInput<typeof diagnoseQueue>;
export type TelemetryObservation = OperationOutput<typeof readTelemetry>;
export type FleetPlan = OperationOutput<typeof prepareFleet>;
export type WorkerSummary = OperationOutput<
  typeof listWorkers
>['entries'][number];

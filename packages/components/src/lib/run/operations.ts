// The gateway operations the run frame and the Now page use, and nothing else.
import {
  nexusOperations,
  workflowObservationOperations,
  workflowOperations,
  workflowExplainOperation,
  type OperationOutput,
} from 'sempiternal-web';

export const describeWorkflow = workflowOperations.describe;
export const explainWorkflow = workflowExplainOperation;
export const readStackTrace = workflowObservationOperations.stackTrace;
export const describeAttachedNexus = nexusOperations.attached;
export const readHistory = workflowOperations.history;

export type WorkflowDescription = OperationOutput<typeof describeWorkflow>;
export type WorkflowExplanation = OperationOutput<typeof explainWorkflow>;
export type StackTraceReading = OperationOutput<typeof readStackTrace>;
export type AttachedNexus = OperationOutput<typeof describeAttachedNexus>;
export type WorkflowResult = OperationOutput<typeof workflowOperations.result>;

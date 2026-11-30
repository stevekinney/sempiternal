// The gateway operations the domain view uses, and nothing else. The view reads the workflow
// type's registered contract with `application.describe`, lists runs with `workflow.search`, reads
// each run's decision with `workflow.query`, and follows the head run with
// `workflow-stream.poll`. A decision is the signal or the update the contract names.
import {
  applicationManifestOperation,
  workflowOperations,
  workflowStreamOperations,
  type OperationOutput,
} from 'temporal-web';

export const describeApplication = applicationManifestOperation;
export const searchWorkflows = workflowOperations.search;
export const queryWorkflow = workflowOperations.query;
export const signalWorkflow = workflowOperations.signal;
export const updateWorkflow = workflowOperations.update;
export const pollStream = workflowStreamOperations.poll;

export type ApplicationManifest = OperationOutput<typeof describeApplication>;
export type DeclaredWorkflow = ApplicationManifest['workflows'][number];
export type WorkflowSummary = OperationOutput<
  typeof searchWorkflows
>['entries'][number];

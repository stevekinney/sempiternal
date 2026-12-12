// The gateway operations the domain view uses, and nothing else. The view reads the workflow
// type's registered contract with `application.describe`, lists runs with `workflow.search`, reads
// each run's approval request and audit trail with `approval.inspect`, follows the head run with
// `workflow-stream.poll`, and records a decision with `approval.decide`, which the host sends as
// the protocol's Update on the reviewer's behalf.
import {
  applicationManifestOperation,
  approvalOperations,
  workflowOperations,
  workflowStreamOperations,
  type OperationOutput,
} from 'sempiternal-web';

export const describeApplication = applicationManifestOperation;
export const searchWorkflows = workflowOperations.search;
export const inspectApproval = approvalOperations.inspect;
export const decideApproval = approvalOperations.decide;
export const pollStream = workflowStreamOperations.poll;

export type ApplicationManifest = OperationOutput<typeof describeApplication>;
export type DeclaredWorkflow = ApplicationManifest['workflows'][number];
export type WorkflowSummary = OperationOutput<
  typeof searchWorkflows
>['entries'][number];

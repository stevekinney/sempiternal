// The gateway operations this page uses, and nothing else. The chain is read as the newest run
// (`workflow.describe` on the workflow id), the runs Visibility lists for it (`workflow.search`),
// the relations between them (`workflow.trace`) and each run's own description, which is where its
// build comes from. `workflow.result` is not read: it waits for a close event, and the trace
// already names the Event that closed each run.
import {
  workflowObservationOperations,
  workflowOperations,
  type OperationOutput,
} from 'sempiternal-web';

export const describeWorkflow = workflowOperations.describe;
export const searchWorkflows = workflowOperations.search;
export const traceWorkflow = workflowObservationOperations.trace;

export type WorkflowDescription = OperationOutput<typeof describeWorkflow>;
export type WorkflowListing = OperationOutput<typeof searchWorkflows>;
export type WorkflowSummary = WorkflowListing['entries'][number];
export type WorkflowTrace = OperationOutput<typeof traceWorkflow>;
export type TraceEdge = WorkflowTrace['edges'][number];
export type TraceNode = WorkflowTrace['nodes'][number];

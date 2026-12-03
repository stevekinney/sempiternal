// Where a workflow id links to: the chain page when the trace found more than one run of that id,
// and Executions filtered by `WorkflowId` otherwise, because a single run has no chain to show.
import type { WorkflowTrace } from '../operations.js';
import { workflowIdQuery } from './query.js';

export type ChainLinkTarget = 'workflow-chain' | 'executions';

/**
 * Counts the distinct runs of the traced workflow id. A child workflow is a run of another id, so
 * a parent with children but one run of its own still links to Executions.
 */
export function chainLinkTarget(
  trace: Pick<WorkflowTrace, 'root' | 'nodes'>,
): ChainLinkTarget {
  const runs = new Set(
    trace.nodes
      .filter(
        (node) =>
          node.execution.workflowId === trace.root.workflowId &&
          node.execution.namespace === trace.root.namespace,
      )
      .map((node) => node.execution.runId),
  );
  return runs.size > 1 ? 'workflow-chain' : 'executions';
}

export const executionsQueryForWorkflowId = workflowIdQuery;

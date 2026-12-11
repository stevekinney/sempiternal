import { createContext } from 'svelte';
import { createReadResource, type ReadResource } from 'temporal-svelte';
import {
  TemporalOperationError,
  type OperationTransport,
  type WorkflowExecution,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../host/types.js';
import {
  deriveRunState,
  type ExplainReading,
  type RunState,
} from '../../lib/run/run-state.js';
import {
  describeWorkflow,
  explainWorkflow,
  type WorkflowDescription,
} from '../../lib/run/operations.js';
import { scopeKeyOf } from '../../resources/scope-key.js';

/** What the frame reads once for every tab: how the run stands, and whether a worker polls it. */
export type RunReading = {
  description: WorkflowDescription;
  explain: ExplainReading;
};

/**
 * Reads one run. `workflow.describe` comes first because it says whether the run is open. Only an
 * open run is explained, since a closed run has no pending work and no queue to diagnose. An
 * explanation that fails is kept as the failure it was and the run stays readable from its
 * description alone.
 */
export function createRunReading(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  workflowId: () => string;
  runId: () => string;
}): ReadResource<RunReading> {
  return createReadResource<
    { scope: string; workflowId: string; runId: string },
    RunReading
  >({
    operationId: describeWorkflow.descriptor.id,
    readInput: () => ({
      scope: scopeKeyOf(options.transport(), options.scope()),
      workflowId: options.workflowId(),
      runId: options.runId(),
    }),
    key: (input) =>
      JSON.stringify([input.scope, 'run', input.workflowId, input.runId]),
    scopeKey: ({ scope }) => scope,
    shouldReadAutomatically: () => options.scope().namespace !== undefined,
    read: async ({ workflowId, runId }, signal) => {
      const transport = options.transport();
      const { connectionId, namespace = '' } = options.scope();
      const execution: WorkflowExecution = {
        kind: 'workflow-execution',
        connectionId,
        namespace,
        workflowId,
        runId,
      };
      const description = await transport.execute(
        describeWorkflow,
        { selector: execution },
        { signal },
      );
      const state = deriveRunState(description, undefined);
      if (state.phase === 'closed')
        return { description, explain: { state: 'skipped' } };
      try {
        const explanation = await transport.execute(
          explainWorkflow,
          { execution },
          { signal },
        );
        return { description, explain: { state: 'read', explanation } };
      } catch (error) {
        if (signal.aborted) throw error;
        return {
          description,
          explain: {
            state: 'failed',
            code:
              error instanceof TemporalOperationError
                ? error.detail.code
                : 'INTERNAL',
          },
        };
      }
    },
    freshness: { staleAfterMs: 30_000, focus: true, reconnect: true },
  });
}

/** The run the frame reads, for the page inside it. */
export type RunContext = {
  workflowId: string;
  runId: string;
  reading: ReadResource<RunReading>;
  /** The run's state, once the description has answered. */
  state: RunState | undefined;
};

export const [getRunContext, setRunContext] = createContext<() => RunContext>();

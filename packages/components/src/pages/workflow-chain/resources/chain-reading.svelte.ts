import { createReadResource, type ReadResource } from 'temporal-svelte';
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';
import type { DescriptionResult } from '../lib/chain-model.js';
import { workflowIdQuery } from '../lib/query.js';
import {
  describeWorkflow,
  searchWorkflows,
  traceWorkflow,
  type WorkflowDescription,
  type WorkflowSummary,
  type WorkflowTrace,
} from '../operations.js';
import type { TraceLimitChoice } from '../lib/trace-limits.js';
import { traceLimits } from '../lib/trace-limits.js';

export type ChainReading = {
  newest: WorkflowDescription;
  listed: WorkflowSummary[];
  /** Why Visibility could not list the runs, when it could not. The chain then shows what the trace found. */
  listingError: OperationError | undefined;
  trace: WorkflowTrace | undefined;
  traceError: OperationError | undefined;
  descriptions: Map<string, DescriptionResult>;
};

/** The failure a read ended in, as the gateway reported it. Anything else is an internal failure. */
function resourceError(operationId: string, error: unknown): OperationError {
  if (error instanceof TemporalOperationError) return error.detail;
  return {
    operationId,
    code: 'INTERNAL',
    message: 'The request could not be completed.',
    retry: 'unknown',
    outcome: 'not-dispatched',
  };
}

const pageSize = 200;
/** No more runs than the trace can read are described, because a description is one request. */
const describedRuns = 32;
const concurrency = 4;

/**
 * Reads one workflow id as a chain: the newest run (`workflow.describe` on the id), the runs
 * Visibility lists for it (`workflow.search`), the relations between them (`workflow.trace`) and
 * each run's own description, which is where its build comes from. Only the newest run's
 * description is required. A listing, a trace or one run's description that fails is kept as the
 * failure it was, so the page shows what it could read and says what it could not.
 */
export function createChainReading(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  workflowId: () => string;
  limit: () => TraceLimitChoice;
}): ReadResource<ChainReading> {
  return createReadResource<
    { scope: string; workflowId: string; limit: TraceLimitChoice },
    ChainReading
  >({
    operationId: describeWorkflow.descriptor.id,
    readInput: () => ({
      scope: scopeKeyOf(options.transport(), options.scope()),
      workflowId: options.workflowId(),
      limit: options.limit(),
    }),
    key: (input) =>
      JSON.stringify([
        input.scope,
        'workflow-chain',
        input.workflowId,
        input.limit,
      ]),
    scopeKey: ({ scope }) => scope,
    shouldReadAutomatically: () => options.scope().namespace !== undefined,
    read: async ({ workflowId, limit }, signal) => {
      const transport = options.transport();
      const namespace = options.scope().namespace ?? '';
      const connectionId = options.scope().connectionId;
      const newest = await transport.execute(
        describeWorkflow,
        {
          selector: {
            kind: 'workflow-chain',
            connectionId,
            namespace,
            workflowId,
          },
        },
        { signal },
      );

      const listed: WorkflowSummary[] = [];
      let listingError: OperationError | undefined;
      try {
        let cursor: string | undefined;
        do {
          const page = await transport.execute(
            searchWorkflows,
            {
              criteria: { namespace, query: workflowIdQuery(workflowId) },
              pageSize,
              ...(cursor === undefined ? {} : { cursor }),
            },
            { signal },
          );
          listed.push(...page.entries);
          cursor = page.cursor;
        } while (cursor !== undefined && listed.length < 1000);
      } catch (error) {
        if (signal.aborted) throw error;
        listingError = resourceError(searchWorkflows.descriptor.id, error);
      }

      let trace: WorkflowTrace | undefined;
      let traceError: OperationError | undefined;
      try {
        trace = await transport.execute(
          traceWorkflow,
          {
            execution: newest.execution,
            maxRuns: traceLimits[limit].maxRuns,
            maxEventsPerRun: traceLimits[limit].maxEventsPerRun,
          },
          { signal },
        );
      } catch (error) {
        if (signal.aborted) throw error;
        traceError = resourceError(traceWorkflow.descriptor.id, error);
      }

      const runIds = new Set<string>();
      for (const entry of listed) runIds.add(entry.execution.runId);
      for (const node of trace?.nodes ?? [])
        if (node.execution.workflowId === workflowId)
          runIds.add(node.execution.runId);
      runIds.delete(newest.execution.runId);
      const toDescribe = [...runIds].slice(0, describedRuns);

      const descriptions = new Map<string, DescriptionResult>();
      let next = 0;
      const worker = async () => {
        while (next < toDescribe.length) {
          const runId = toDescribe[next++] as string;
          try {
            const description = await transport.execute(
              describeWorkflow,
              {
                selector: {
                  kind: 'workflow-execution',
                  connectionId,
                  namespace,
                  workflowId,
                  runId,
                },
              },
              { signal },
            );
            descriptions.set(runId, { state: 'read', description });
          } catch (error) {
            if (signal.aborted) throw error;
            const failure = resourceError(
              describeWorkflow.descriptor.id,
              error,
            );
            descriptions.set(runId, {
              state: 'failed',
              code: failure.code,
              message: failure.message,
            });
          }
        }
      };
      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, toDescribe.length) },
          worker,
        ),
      );
      return { newest, listed, listingError, trace, traceError, descriptions };
    },
    freshness: { staleAfterMs: 30_000, focus: true, reconnect: true },
  });
}

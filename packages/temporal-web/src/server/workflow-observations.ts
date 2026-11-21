import proto from '@temporalio/proto';
import type { HistoryEvent } from '../history-events.js';
import type { OperationOutput } from '../operation.js';
import { referenceKey, workflowExecutionSchema } from '../references.js';
import type { WorkflowExecution } from '../references.js';
import { workflowOperations } from '../workflow.js';
import {
  workflowMetadataOperation,
  workflowStackTraceOperation,
  workflowTraceOperation,
} from '../workflow-observations.js';
import { scopedCall } from './connection.js';
import type { TemporalConnection } from './connection.js';
import { normalizePayload } from './data-converter.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';
import { normalizeHistoryEvent, normalizeMessage } from './protobuf.js';

const service = proto.temporal.api.workflowservice.v1;
type Trace = OperationOutput<typeof workflowTraceOperation>;

function relationships(
  execution: WorkflowExecution,
  event: HistoryEvent,
): Trace['edges'] {
  const evidence = { observedIn: execution, eventId: event.eventId };
  if (event.type === 'child-workflow-execution-started') {
    if (!event.attributes.workflowExecution) return [];
    const child = workflowExecutionSchema.safeParse({
      ...execution,
      ...event.attributes.workflowExecution,
      namespace: event.attributes.namespace ?? execution.namespace,
    });
    return child.success
      ? [
          {
            ...evidence,
            relation: 'parent-child',
            from: execution,
            to: child.data,
          },
        ]
      : [];
  }
  if (event.type === 'workflow-execution-started') {
    const edges: Trace['edges'] = [];
    const parent = workflowExecutionSchema.safeParse({
      ...execution,
      ...event.attributes.parentWorkflowExecution,
      namespace: event.attributes.parentWorkflowNamespace,
    });
    if (parent.success)
      edges.push({
        ...evidence,
        relation: 'parent-child',
        from: parent.data,
        to: execution,
      });
    const previous = workflowExecutionSchema.safeParse({
      ...execution,
      runId: event.attributes.continuedExecutionRunId,
    });
    if (previous.success)
      edges.push({
        ...evidence,
        relation: 'successor',
        from: previous.data,
        to: execution,
      });
    return edges;
  }
  if (
    !event.attributes ||
    !('newExecutionRunId' in event.attributes) ||
    ![
      'workflow-execution-completed',
      'workflow-execution-failed',
      'workflow-execution-timed-out',
      'workflow-execution-continued-as-new',
    ].includes(event.type)
  )
    return [];
  const next = workflowExecutionSchema.safeParse({
    ...execution,
    runId: event.attributes.newExecutionRunId,
  });
  return next.success
    ? [{ ...evidence, relation: 'successor', from: execution, to: next.data }]
    : [];
}

/** Install the Worker built-in Queries and bounded, History-backed Run relationships. */
export function createWorkflowObservationOperations({
  connection,
  workflowService,
}: TemporalConnection) {
  async function query(
    execution: WorkflowExecution,
    queryName: string,
    context: CallContext,
  ) {
    await context.checkAuthorization(
      workflowOperations.query.descriptor,
      execution,
      {
        execution,
        name: queryName,
        arguments: { encoding: 'application', values: [] },
      },
    );
    const response = await scopedCall(connection, context, () =>
      workflowService.queryWorkflow({
        namespace: execution.namespace,
        execution: { workflowId: execution.workflowId, runId: execution.runId },
        query: { queryType: queryName, queryArgs: { payloads: [] } },
      }),
    );
    if (response.queryRejected && response.queryResult)
      throw new Error(
        'Temporal returned both rejection and results for a Workflow Query',
      );
    return {
      result: response.queryResult?.payloads?.map(normalizePayload) ?? [],
      state: response.queryRejected
        ? ('rejected' as const)
        : ('observed' as const),
      observation: normalizeMessage(service.QueryWorkflowResponse, response),
    };
  }

  return [
    installOperation(
      workflowMetadataOperation,
      async ({ execution }, context) => ({
        execution,
        queryName: '__temporal_workflow_metadata' as const,
        ...(await query(execution, '__temporal_workflow_metadata', context)),
      }),
    ),
    installOperation(
      workflowStackTraceOperation,
      async ({ execution, mode }, context) => {
        const queryName =
          mode === 'enhanced' ? '__enhanced_stack_trace' : '__stack_trace';
        return workflowStackTraceOperation.output.parse({
          execution,
          queryName,
          ...(await query(execution, queryName, context)),
        });
      },
    ),
    installOperation(
      workflowTraceOperation,
      async (input, context): Promise<Trace> => {
        const root = input.execution;
        const queue = [root];
        const enqueued = new Set([referenceKey(root)]);
        const nodes: Trace['nodes'] = [];
        const edges: Trace['edges'] = [];
        const maxEdges = 2000;
        let partial = false;
        for (const execution of queue) {
          let inspectedEvents = 0;
          let clipped = false;
          let token: Uint8Array | undefined;
          try {
            if (execution !== root)
              await context.checkAuthorization(
                workflowTraceOperation.descriptor,
                execution,
                { ...input, execution },
              );
            await context.checkAuthorization(
              workflowOperations.history.descriptor,
              execution,
              { execution, source: 'history' },
            );
            for (
              let page = 0;
              page < 32 && inspectedEvents < input.maxEventsPerRun;
              page++
            ) {
              const response = await scopedCall(connection, context, () =>
                workflowService.getWorkflowExecutionHistory({
                  namespace: execution.namespace,
                  execution: {
                    workflowId: execution.workflowId,
                    runId: execution.runId,
                  },
                  nextPageToken: token,
                  maximumPageSize: Math.min(
                    1000,
                    input.maxEventsPerRun - inspectedEvents,
                  ),
                  skipArchival: true,
                }),
              );
              if (response.rawHistory?.length)
                throw new Error('Decoded History was not available');
              const events = response.history?.events ?? [];
              const remaining = input.maxEventsPerRun - inspectedEvents;
              clipped ||= events.length > remaining;
              for (const event of events.slice(0, remaining)) {
                inspectedEvents++;
                for (const edge of relationships(
                  execution,
                  normalizeHistoryEvent(event),
                )) {
                  if (edges.length < maxEdges) edges.push(edge);
                  else partial = true;
                  const related =
                    referenceKey(edge.from) === referenceKey(execution)
                      ? edge.to
                      : edge.from;
                  const key = referenceKey(related);
                  if (enqueued.has(key)) continue;
                  if (queue.length === input.maxRuns) {
                    partial = true;
                    continue;
                  }
                  enqueued.add(key);
                  queue.push(related);
                }
              }
              token = response.nextPageToken ?? undefined;
              if (!token?.length) break;
            }
            const incomplete = clipped || !!token?.length;
            partial ||= incomplete;
            nodes.push({
              execution,
              inspectedEvents,
              history: incomplete ? 'partial' : 'complete',
            });
          } catch (error) {
            if (execution === root && !inspectedEvents) throw error;
            context.signal.throwIfAborted();
            partial = true;
            nodes.push({
              execution,
              inspectedEvents,
              history: inspectedEvents ? 'partial' : 'unavailable',
            });
          }
        }
        return {
          root,
          nodes,
          edges,
          partial,
          limits: {
            maxRuns: input.maxRuns,
            maxEventsPerRun: input.maxEventsPerRun,
          },
          observation: {},
        };
      },
    ),
  ];
}

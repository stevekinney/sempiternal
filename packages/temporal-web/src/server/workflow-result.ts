import proto from '@temporalio/proto';
import { z } from 'zod';
import { inspectFailure } from '../failure.js';
import type { HistoryEvent } from '../history-events.js';
import type { OperationOutput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import type { WorkflowExecution } from '../references.js';
import { payloadSchema } from '../wire.js';
import { workflowResultOperation } from '../workflow-result.js';
import { scopedCall } from './connection.js';
import type { TemporalConnection } from './connection.js';
import { installOperation } from './execute.js';
import { normalizeHistoryEvent } from './protobuf.js';

const closeEventFilter =
  proto.temporal.api.enums.v1.HistoryEventFilterType
    .HISTORY_EVENT_FILTER_TYPE_CLOSE_EVENT;
const payloads = z.object({ payloads: z.array(payloadSchema).default([]) });

function closeResult(
  execution: WorkflowExecution,
  event: HistoryEvent,
): OperationOutput<typeof workflowResultOperation> {
  const evidence = { execution, eventId: event.eventId };
  const { attributes } = event;
  const nextExecution =
    attributes &&
    'newExecutionRunId' in attributes &&
    typeof attributes.newExecutionRunId === 'string' &&
    attributes.newExecutionRunId
      ? { ...execution, runId: attributes.newExecutionRunId }
      : undefined;
  const continuation = nextExecution ? { nextExecution } : {};
  switch (event.type) {
    case 'workflow-execution-completed':
      return {
        ...evidence,
        status: 'completed',
        result: payloads.parse(event.attributes.result ?? {}).payloads,
        ...continuation,
      };
    case 'workflow-execution-failed':
      return {
        ...evidence,
        status: 'failed',
        ...(event.attributes.failure && {
          failure: inspectFailure(event.attributes.failure),
        }),
        ...(event.attributes.retryState === undefined
          ? {}
          : { retryState: event.attributes.retryState }),
        ...continuation,
      };
    case 'workflow-execution-timed-out':
      return {
        ...evidence,
        status: 'timed-out',
        ...(event.attributes.retryState === undefined
          ? {}
          : { retryState: event.attributes.retryState }),
        ...continuation,
      };
    case 'workflow-execution-canceled':
      return {
        ...evidence,
        status: 'canceled',
        details: payloads.parse(event.attributes.details ?? {}).payloads,
      };
    case 'workflow-execution-terminated':
      return {
        ...evidence,
        status: 'terminated',
        ...(event.attributes.reason === undefined
          ? {}
          : { reason: event.attributes.reason }),
        details: payloads.parse(event.attributes.details ?? {}).payloads,
      };
    case 'workflow-execution-continued-as-new':
      if (!nextExecution)
        throw new Error('Continue-as-New close event has no successor Run ID');
      return { ...evidence, status: 'continued-as-new', nextExecution };
    default:
      throw new Error('Temporal returned an unexpected Workflow close event');
  }
}

export function installWorkflowResult({
  connection,
  workflowService,
}: TemporalConnection) {
  return installOperation(workflowResultOperation, async (input, context) => {
    let { execution } = input;
    let nextPageToken: Uint8Array | undefined;
    const visited = new Set([execution.runId]);
    for (;;) {
      context.signal.throwIfAborted();
      const response = await scopedCall(connection, context, () =>
        workflowService.getWorkflowExecutionHistory({
          namespace: execution.namespace,
          execution: {
            workflowId: execution.workflowId,
            runId: execution.runId,
          },
          historyEventFilterType: closeEventFilter,
          waitNewEvent: true,
          skipArchival: true,
          nextPageToken,
        }),
      );
      if (response.rawHistory?.length)
        throw new Error(
          'Temporal returned raw History instead of a close event',
        );
      const [event, additional] = response.history?.events ?? [];
      if (!event) {
        nextPageToken = response.nextPageToken ?? undefined;
        continue;
      }
      if (additional)
        throw new Error('Temporal returned multiple Workflow close events');
      const result = workflowResultOperation.output.parse(
        closeResult(execution, normalizeHistoryEvent(event)),
      );
      if (
        !input.followRuns ||
        !('nextExecution' in result) ||
        !result.nextExecution
      )
        return result;
      execution = result.nextExecution;
      if (visited.size >= 100 || visited.has(execution.runId))
        throw new TemporalOperationError({
          code: 'CONFLICT',
          operationId: workflowResultOperation.descriptor.id,
          message: `The Workflow result wait reached its Run traversal limit. Resume from Run ${execution.runId}.`,
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      await context.checkAuthorization(
        workflowResultOperation.descriptor,
        execution,
        { ...input, execution },
      );
      visited.add(execution.runId);
      nextPageToken = undefined;
    }
  });
}

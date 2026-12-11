import { createHash } from 'node:crypto';
import {
  WorkflowNotFoundError,
  WorkflowUpdateFailedError,
  WorkflowUpdateRPCTimeoutOrCancelledError,
} from '@temporalio/client';
import type { Client } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import proto from '@temporalio/proto';
import { z } from 'zod';
import type { OperationOutput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import { runIdSchema } from '../references.js';
import type { WorkflowExecution } from '../references.js';
import { base64Schema, base64ToBytes } from '../wire.js';
import { workflowStreamOperations as operations } from '../workflow-streams.js';
import { scopedCall } from './connection.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';
import { normalizeMessage } from './protobuf.js';

const { api } = proto.temporal;
const { Payload } = api.common.v1;
const pollResult = z.object({
  items: z
    .array(
      z.object({
        topic: z.string(),
        data: base64Schema,
        offset: z.int().nonnegative(),
      }),
    )
    .max(25_000),
  next_offset: z.int().nonnegative(),
  more_ready: z.boolean(),
});

/** Install the pinned SDK Workflow Streams protocol for explicitly registered exact runs. */
export function createWorkflowStreamOperations(configuration: {
  registeredClient(
    execution: WorkflowExecution,
    context: CallContext,
  ): Client | undefined | Promise<Client | undefined>;
}) {
  async function registered(
    execution: WorkflowExecution,
    context: CallContext,
    id: string,
  ) {
    const client = await configuration.registeredClient(execution, context);
    context.signal.throwIfAborted();
    if (!client || client.workflow.options.namespace !== execution.namespace)
      throw new TemporalOperationError({
        operationId: id,
        code: 'UNSUPPORTED',
        message: 'Workflow Streams is not registered for this execution.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      });
    return client;
  }

  async function closed(
    client: Client,
    execution: WorkflowExecution,
    context: CallContext,
  ) {
    const history = await scopedCall(client.connection, context, () =>
      client.workflowService.getWorkflowExecutionHistory({
        namespace: execution.namespace,
        execution,
        skipArchival: true,
        historyEventFilterType:
          api.enums.v1.HistoryEventFilterType
            .HISTORY_EVENT_FILTER_TYPE_CLOSE_EVENT,
      }),
    );
    const last = history.history?.events?.at(-1);
    if (!last)
      throw new TemporalOperationError({
        operationId: operations.poll.descriptor.id,
        code: 'UNAVAILABLE',
        message: 'The Workflow stream close event is not available.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      });
    const runId = runIdSchema.safeParse(
      last.workflowExecutionContinuedAsNewEventAttributes?.newExecutionRunId,
    );
    return {
      state: 'closed' as const,
      nextExecution: runId.success
        ? { ...execution, runId: runId.data }
        : undefined,
    };
  }

  return [
    installOperation(operations.offset, async ({ execution }, context) => {
      const client = await registered(
        execution,
        context,
        operations.offset.descriptor.id,
      );
      const handle = client.workflow.getHandle(
        execution.workflowId,
        execution.runId,
        { followRuns: false },
      );
      const offset = await scopedCall(client.connection, context, () =>
        handle.query<number>('__temporal_workflow_stream_offset'),
      );
      return { offset };
    }),
    installOperation(
      operations.poll,
      async (
        { execution, topics, offset, pollId },
        context,
      ): Promise<OperationOutput<typeof operations.poll>> => {
        const id = operations.poll.descriptor.id;
        const client = await registered(execution, context, id);
        const handle = client.workflow.getHandle(
          execution.workflowId,
          execution.runId,
          { followRuns: false },
        );
        const updateId = `toolkit-stream-${createHash('sha256')
          .update(JSON.stringify([execution.runId, topics, offset, pollId]))
          .digest('hex')}`;
        let response: unknown;
        try {
          response = await scopedCall(client.connection, context, async () => {
            const update = await handle.startUpdate(
              '__temporal_workflow_stream_poll',
              {
                args: [{ topics, from_offset: offset }],
                updateId,
                waitForStage: 'ACCEPTED',
              },
            );
            if (update.workflowRunId !== execution.runId)
              throw new Error('Workflow stream poll changed Run ID');
            return await update.result();
          });
        } catch (error) {
          context.signal.throwIfAborted();
          const failure =
            error instanceof WorkflowUpdateFailedError &&
            error.cause instanceof ApplicationFailure
              ? error.cause.type
              : undefined;
          if (failure === 'TruncatedOffset') return { state: 'truncated' };
          if (failure === 'StreamDraining') return { state: 'draining' };
          if (
            failure === 'AcceptedUpdateCompletedWorkflow' ||
            error instanceof WorkflowNotFoundError
          )
            return closed(client, execution, context);
          if (error instanceof WorkflowUpdateRPCTimeoutOrCancelledError)
            throw new TemporalOperationError({
              operationId: id,
              code: 'DEADLINE_EXCEEDED',
              message: 'The Workflow stream poll deadline elapsed.',
              retry: 'safe-to-retry',
              outcome: 'not-dispatched',
            });
          throw error;
        }
        try {
          const result = pollResult.parse(response);
          const selected = new Set(topics);
          const firstOffset = result.items[0]?.offset ?? result.next_offset;
          const retainedFrom =
            selected.size === 0 && offset === 0 && firstOffset > 0
              ? firstOffset
              : undefined;
          let previous = (retainedFrom ?? offset) - 1;
          let bytes = 0;
          const items = result.items.map((item) => {
            bytes += item.data.length + item.topic.length;
            if (
              item.offset <= previous ||
              (selected.size === 0 && item.offset !== previous + 1) ||
              item.offset >= result.next_offset ||
              (selected.size > 0 && !selected.has(item.topic)) ||
              bytes > 4_000_000
            )
              throw new Error('Invalid Workflow stream batch');
            previous = item.offset;
            return {
              topic: item.topic,
              offset: item.offset,
              payload: normalizeMessage(
                Payload,
                Payload.decode(base64ToBytes(item.data)),
              ),
            };
          });
          if (
            result.next_offset < offset ||
            (selected.size === 0 && result.next_offset !== previous + 1) ||
            (result.more_ready && result.next_offset === offset)
          )
            throw new Error('Invalid Workflow stream offset');
          return {
            state: 'items',
            items,
            nextOffset: result.next_offset,
            moreReady: result.more_ready,
            retainedFrom,
          };
        } catch (cause) {
          throw new TemporalOperationError(
            {
              operationId: id,
              code: 'INVALID_RESPONSE',
              message:
                'Temporal returned an invalid or oversized Workflow stream batch.',
              retry: 'do-not-retry',
              outcome: 'not-dispatched',
            },
            { cause },
          );
        }
      },
    ),
  ];
}

import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import Long from 'long';
import { TemporalOperationError } from '../protocol.js';
import {
  appendHistory,
  emptyHistory,
  exportEncodedHistory,
} from '../history.js';
import type { ReplayMetadata } from '../history.js';
import type { WorkflowExecution } from '../references.js';
import type { OperationInput, OperationOutput } from '../operation.js';
import { base64ToBytes } from '../wire.js';
import { workflowOperations as operations } from '../workflow.js';
import type { HistoryEvent } from '../workflow.js';
import { scopedCall } from './connection.js';
import type { TemporalConnection } from './connection.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';
import { normalizeMessage, time } from './protobuf.js';
import { accepted, cursor } from './rpc.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
const { HistoryEvent: ProtoHistoryEvent } = api.history.v1;
type ResetInput = OperationInput<typeof operations.reset>;
type ExportInput = Required<OperationInput<typeof operations.exportHistory>>;
const terminalEvents = new Set<number>([
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_EXECUTION_FAILED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_EXECUTION_TIMED_OUT,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_EXECUTION_CANCELED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_EXECUTION_TERMINATED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_EXECUTION_CONTINUED_AS_NEW,
]);
const resetKinds = new Set<number>([
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_TASK_STARTED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_TASK_COMPLETED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_TASK_FAILED,
  api.enums.v1.EventType.EVENT_TYPE_WORKFLOW_TASK_TIMED_OUT,
]);

function event(value: temporal.api.history.v1.IHistoryEvent): HistoryEvent {
  const observation = normalizeMessage(
    ProtoHistoryEvent,
    ProtoHistoryEvent.create(value),
  );
  if (typeof observation.eventId !== 'string')
    throw new Error('Temporal history event lacked its event ID');
  return {
    eventId: observation.eventId,
    eventType: value.eventType ?? undefined,
    eventTime: time(observation.eventTime),
    observation,
  };
}

function exportError(
  operationId: string,
  message: string,
  code: 'UNSUPPORTED' | 'CONFLICT' = 'CONFLICT',
) {
  return new TemporalOperationError({
    code,
    operationId,
    message,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });
}

export function createWorkflowHistoryOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  identity: string,
  historyExportMetadata?: (
    execution: WorkflowExecution,
  ) => ReplayMetadata | undefined | Promise<ReplayMetadata | undefined>,
) {
  const call = <T>(context: CallContext, operation: () => Promise<T>) =>
    scopedCall(connection, context, operation);
  const mutate = <T>(context: CallContext, operation: () => Promise<T>) => {
    context.markDispatched();
    return call(context, operation);
  };
  async function history(
    input: { execution: WorkflowExecution; pageSize?: number; cursor?: string },
    context: CallContext,
    longPoll: boolean,
    allowArchive = false,
  ) {
    const result = await call(context, () =>
      rpc.getWorkflowExecutionHistory({
        namespace: input.execution.namespace,
        execution: input.execution,
        nextPageToken: input.cursor ? base64ToBytes(input.cursor) : undefined,
        maximumPageSize: input.pageSize ?? 100,
        skipArchival: !allowArchive,
        waitNewEvent: longPoll,
      }),
    );
    if (result.rawHistory?.length)
      throw new Error(
        'Temporal returned raw history blobs without decoded events',
      );
    return {
      execution: input.execution,
      source: result.archived ? ('archival' as const) : ('history' as const),
      entries: result.history?.events?.map(event) ?? [],
      cursor: cursor(result.nextPageToken),
    };
  }

  async function checkReset(input: ResetInput, context: CallContext) {
    const reference = input.execution;
    await context.checkAuthorization(operations.history.descriptor, reference, {
      execution: reference,
      source: 'history',
    });
    let pageCursor: string | undefined;
    let found: HistoryEvent | undefined;
    for (let pages = 0; pages < 100; pages++) {
      const page = await history(
        { execution: reference, cursor: pageCursor, pageSize: 1000 },
        context,
        false,
      );
      found = page.entries.find(
        (item) => item.eventId === input.workflowTaskFinishEventId,
      );
      if (found || !page.cursor) break;
      if (page.cursor === pageCursor)
        throw new Error('History pagination did not advance');
      pageCursor = page.cursor;
    }
    const eventType = found?.eventType;
    if (!found || eventType === undefined || !resetKinds.has(eventType)) {
      throw new TemporalOperationError({
        operationId: operations.reset.descriptor.id,
        code: 'INVALID_INPUT',
        message: 'Select a recorded, eligible Workflow Task reset boundary.',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
    }
    const selector = {
      kind: 'workflow-chain' as const,
      connectionId: reference.connectionId,
      namespace: reference.namespace,
      workflowId: reference.workflowId,
    };
    await context.checkAuthorization(operations.describe.descriptor, selector, {
      selector,
    });
    const current = await call(context, () =>
      rpc.describeWorkflowExecution({
        namespace: reference.namespace,
        execution: { workflowId: reference.workflowId },
      }),
    );
    const runId = current.workflowExecutionInfo?.execution?.runId;
    if (!runId) throw new Error('Temporal did not identify the current run');
    if (input.observedCurrentRunId && input.observedCurrentRunId !== runId) {
      throw new TemporalOperationError({
        operationId: operations.reset.descriptor.id,
        code: 'CONFLICT',
        message: 'The current Workflow run changed after preparation.',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
    }
    return {
      current: { ...reference, runId },
      currentStatus: current.workflowExecutionInfo?.status ?? undefined,
      boundary: {
        eventId: found.eventId,
        eventTime: found.eventTime,
        eventType,
      },
    };
  }

  function authorizeExport(input: ExportInput, context: CallContext) {
    return context.checkAuthorization(
      operations.history.descriptor,
      input.execution,
      input,
    );
  }

  async function readExportHistory(
    input: ExportInput,
    context: CallContext,
    operationId: string,
  ) {
    const { execution, source } = input;
    let index = emptyHistory(execution);
    let bytes = 0;
    for (let pages = 0; pages < 100; pages++) {
      const page = await history(
        { execution, cursor: index.cursor, pageSize: 250 },
        context,
        false,
        source === 'allow-archive',
      );
      bytes += Buffer.byteLength(JSON.stringify(page.entries));
      if (bytes > 16 * 1024 * 1024)
        throw exportError(
          operationId,
          'History exceeds the export byte budget.',
        );
      if (page.cursor && page.cursor === index.cursor)
        throw new Error('History export cursor did not advance');
      index = appendHistory(index, page, 25_000);
      if (!page.cursor) {
        if (!index.events.length || index.gaps.length || index.truncated)
          throw exportError(
            operationId,
            'Export requires a complete, gap-free history sample.',
          );
        await authorizeExport(input, context);
        return { ...index, source: page.source };
      }
    }
    throw exportError(
      operationId,
      'History exceeds the export traversal budget.',
    );
  }

  return [
    installOperation(operations.history, (input, context) =>
      history(input, context, false, input.source === 'allow-archive'),
    ),
    installOperation(operations.reverseHistory, async (input, context) => {
      const { execution, pageSize, cursor: continuation } = input;
      const result = await call(context, () =>
        rpc.getWorkflowExecutionHistoryReverse({
          namespace: execution.namespace,
          execution,
          maximumPageSize: pageSize ?? 100,
          nextPageToken: continuation ? base64ToBytes(continuation) : undefined,
        }),
      );
      return {
        execution,
        source: 'history' as const,
        order: 'newest-first' as const,
        entries: result.history?.events?.map(event) ?? [],
        cursor: cursor(result.nextPageToken),
      };
    }),
    installOperation(operations.followHistory, (input, context) =>
      history(input, context, true),
    ),
    installOperation(operations.exportHistory, async (input, context) => {
      const operationId = operations.exportHistory.descriptor.id;
      await authorizeExport(input, context);
      const metadata = await historyExportMetadata?.(input.execution);
      if (!metadata)
        throw exportError(
          operationId,
          'Replay metadata is unavailable for this execution.',
          'UNSUPPORTED',
        );
      const index = await readExportHistory(input, context, operationId);
      if (!terminalEvents.has(index.events.at(-1)?.eventType ?? -1))
        throw exportError(
          operationId,
          'Replay export requires the recorded terminal event.',
        );
      return exportEncodedHistory(index, metadata);
    }),
    installOperation(
      operations.exportDiagnosticHistory,
      async (input, context) => {
        await authorizeExport(input, context);
        const index = await readExportHistory(
          input,
          context,
          operations.exportDiagnosticHistory.descriptor.id,
        );
        return {
          version: 1,
          mode: 'redacted-diagnostic',
          replayable: false,
          execution: input.execution,
          source: index.source,
          observedAt: index.receiptTime,
          manifest: {
            strategy: 'allowlisted-event-metadata',
            retainedEventFields: ['eventId', 'eventType', 'eventTime'],
          },
          timeline: index.events.map(({ eventId, eventType, eventTime }) => ({
            eventId,
            eventType,
            eventTime,
          })),
        } satisfies OperationOutput<typeof operations.exportDiagnosticHistory>;
      },
    ),
    installOperation(operations.prepareReset, async (input, context) => {
      await context.checkAuthorization(
        operations.reset.descriptor,
        input.execution,
        input,
      );
      const observation = await checkReset(input, context);
      const capability = (await context.request.capability?.(
        operations.reset.descriptor.capability,
      )) ?? {
        state: 'unknown' as const,
        reason: 'The host did not report a reset capability state.',
      };
      return {
        source: input.execution,
        ...observation,
        input: { ...input, observedCurrentRunId: observation.current.runId },
        observedAt: Date.now(),
        capability,
        authorization: 'allowed' as const,
        guaranteed: [
          'A successful reset creates a new run at the selected Workflow Task boundary.',
        ],
        unknown: [
          'The current run can change between the final check and dispatch.',
          'Future handler and external effects depend on the new execution.',
        ],
      };
    }),
    installOperation(operations.reset, async (input, context) => {
      await checkReset(input, context);
      await context.checkAuthorization(
        operations.reset.descriptor,
        input.execution,
        input,
      );
      const policies = { signals: 1, none: 2, 'all-eligible': 3 } as const;
      const result = await mutate(context, () =>
        rpc.resetWorkflowExecution({
          namespace: input.execution.namespace,
          workflowExecution: input.execution,
          workflowTaskFinishEventId: Long.fromString(
            input.workflowTaskFinishEventId,
          ),
          identity,
          requestId: input.requestId,
          reason: input.reason,
          resetReapplyType: input.reapply ? policies[input.reapply] : undefined,
        }),
      );
      return {
        ...accepted(
          normalizeMessage(service.ResetWorkflowExecutionResponse, result),
          input.requestId,
        ),
        execution: { ...input.execution, runId: result.runId },
      };
    }),
  ];
}

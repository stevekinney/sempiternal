import { inspectNexusSummary } from '../execution-information.js';
import { inspectNexusEndpoint } from '../nexus-endpoint.js';
import {
  inspectNexusInformation,
  inspectPendingNexusInformation,
} from '../execution-information.js';
import { inspectFailure } from '../failure.js';
import { inspectVisibilityCount } from '../visibility.js';
import type { Connection, Client } from '@temporalio/client';
import type { DataConverter } from '@temporalio/common';
import proto from '@temporalio/proto';
import Long from 'long';
import { inspectSinglePayloadOutcome } from '../execution-outcome.js';
import { nexusOperations as nexus } from '../operations/nexus.js';
import { workflowOperations } from '../workflow.js';
import type { HistoryEvent } from '../workflow.js';
import { TemporalOperationError } from '../protocol.js';
import type { WirePayload, WireRecord } from '../wire.js';
import { wireRecordSchema } from '../wire.js';
import { createPayloadEncoder } from './data-converter.js';
import { normalizeHistoryEvent, normalizeMessage } from './protobuf.js';
import {
  accepted,
  createRpcAdapters,
  cursor,
  toDuration,
  token,
} from './rpc.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
const operator = api.operatorservice.v1;

function observedNexusOutcome(raw: WireRecord) {
  return raw.result === undefined && raw.failure === undefined
    ? undefined
    : inspectSinglePayloadOutcome(raw);
}

async function standalone<T>(operationId: string, dispatch: () => Promise<T>) {
  try {
    return await dispatch();
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 12 &&
      'details' in error &&
      error.details === 'Standalone Nexus operation is disabled'
    ) {
      throw new TemporalOperationError({
        code: 'DISABLED',
        operationId,
        message: 'Standalone Nexus operations are disabled in this namespace.',
        grpcCode: 12,
        retry: 'do-not-retry',
        outcome: 'rejected',
      });
    }
    throw error;
  }
}

type NexusConnection = Pick<Client, 'workflowService'> & {
  connection: Pick<
    Connection,
    'operatorService' | 'withDeadline' | 'withAbortSignal'
  >;
};

export function createNexusOperations(
  { connection, workflowService: rpc }: NexusConnection,
  options: { identity: string; dataConverter?: DataConverter },
) {
  const { read, page, command } = createRpcAdapters(connection);
  const operatorRpc = connection.operatorService;
  const { identity } = options;
  const encode = createPayloadEncoder(options.dataConverter);
  const endpointSpec = (input: {
    name: string;
    targetNamespace: string;
    taskQueue: string;
    description?: WirePayload;
  }) => ({
    name: input.name,
    target: {
      worker: { namespace: input.targetNamespace, taskQueue: input.taskQueue },
    },
    description: input.description
      ? api.common.v1.Payload.fromObject(input.description)
      : undefined,
  });

  return [
    page(
      nexus.listEndpoints,
      async ({ pageSize, cursor: continuation, name }) => {
        const response = await operatorRpc.listNexusEndpoints({
          pageSize,
          nextPageToken: token(continuation),
          name,
        });
        const schema = api.nexus.v1.Endpoint;
        return {
          entries: response.endpoints.map((entry) =>
            inspectNexusEndpoint(
              normalizeMessage(schema, schema.create(entry)),
            ),
          ),
          cursor: cursor(response.nextPageToken),
          observation: normalizeMessage(
            operator.ListNexusEndpointsResponse,
            response,
          ),
        };
      },
    ),
    read(nexus.describeEndpoint, async ({ endpointId }) => {
      const observation = normalizeMessage(
        operator.GetNexusEndpointResponse,
        await operatorRpc.getNexusEndpoint({ id: endpointId }),
      );
      return {
        endpoint: inspectNexusEndpoint(observation.endpoint),
        observation,
      };
    }),
    command(nexus.createEndpoint, async (input, _, send) => {
      const observation = normalizeMessage(
        operator.CreateNexusEndpointResponse,
        await send(() =>
          operatorRpc.createNexusEndpoint({ spec: endpointSpec(input) }),
        ),
      );
      return {
        ...accepted(observation),
        endpoint: inspectNexusEndpoint(observation.endpoint),
      };
    }),
    command(nexus.updateEndpoint, async (input, _, send) => {
      const observation = normalizeMessage(
        operator.UpdateNexusEndpointResponse,
        await send(() =>
          operatorRpc.updateNexusEndpoint({
            id: input.endpointId,
            version: Long.fromString(input.version),
            spec: endpointSpec(input),
          }),
        ),
      );
      return {
        ...accepted(observation),
        endpoint: inspectNexusEndpoint(observation.endpoint),
      };
    }),
    command(nexus.deleteEndpoint, async ({ endpointId, version }, _, send) =>
      accepted(
        normalizeMessage(
          operator.DeleteNexusEndpointResponse,
          await send(() =>
            operatorRpc.deleteNexusEndpoint({
              id: endpointId,
              version: Long.fromString(version),
            }),
          ),
        ),
      ),
    ),
    read(nexus.attached, async ({ execution, scheduledEventId }, context) => {
      await context.checkAuthorization(
        workflowOperations.describe.descriptor,
        execution,
        { selector: execution },
      );
      await context.checkAuthorization(
        workflowOperations.history.descriptor,
        execution,
        { execution, source: 'history' },
      );
      const describe = await rpc.describeWorkflowExecution({
        namespace: execution.namespace,
        execution,
      });
      const pending = describe.pendingNexusOperations?.find(
        (operation) =>
          operation.scheduledEventId?.toString() === scheduledEventId,
      );
      const events: HistoryEvent[] = [];
      let continuation: Uint8Array | undefined;
      for (let pages = 0; pages < 100; pages++) {
        const response = await rpc.getWorkflowExecutionHistory({
          namespace: execution.namespace,
          execution,
          maximumPageSize: 1000,
          nextPageToken: continuation,
          skipArchival: true,
        });
        for (const event of response.history?.events ?? []) {
          const normalized = normalizeHistoryEvent(event);
          const { attributes } = normalized;
          if (
            normalized.type === 'nexus-operation-scheduled'
              ? normalized.eventId === scheduledEventId
              : normalized.type.startsWith('nexus-operation-') &&
                attributes &&
                'scheduledEventId' in attributes &&
                attributes.scheduledEventId === scheduledEventId
          )
            events.push(normalized);
        }
        if (!response.nextPageToken.length) {
          continuation = undefined;
          break;
        }
        continuation = response.nextPageToken;
      }
      if (!pending && events.length === 0 && !continuation) {
        throw new TemporalOperationError({
          code: 'NOT_FOUND',
          operationId: nexus.attached.descriptor.id,
          message: 'No Nexus operation was found at this history event.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      }
      return {
        events,
        historyIncomplete: !!continuation,
        ...(pending
          ? {
              pending: inspectPendingNexusInformation(
                normalizeMessage(
                  api.workflow.v1.PendingNexusOperationInfo,
                  api.workflow.v1.PendingNexusOperationInfo.create(pending),
                ),
              ),
            }
          : {}),
      };
    }),
    command(nexus.start, async (input, _, send) => {
      const { payloads } = await encode(input.input, {
        type: 'nexus',
        endpoint: input.endpoint,
        service: input.service,
        operation: input.operation,
      });
      if (payloads.length > 1)
        throw new TemporalOperationError({
          code: 'INVALID_INPUT',
          operationId: nexus.start.descriptor.id,
          message: 'A Nexus operation accepts one input payload.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      const response = await standalone(nexus.start.descriptor.id, () =>
        send(() =>
          rpc.startNexusOperationExecution({
            namespace: input.namespace,
            identity,
            requestId: input.requestId,
            operationId: input.operationId,
            endpoint: input.endpoint,
            service: input.service,
            operation: input.operation,
            input: payloads[0],
            scheduleToCloseTimeout: toDuration(input.scheduleToCloseTimeout),
            scheduleToStartTimeout: toDuration(input.scheduleToStartTimeout),
            startToCloseTimeout: toDuration(input.startToCloseTimeout),
          }),
        ),
      );
      return {
        ...accepted(
          normalizeMessage(
            service.StartNexusOperationExecutionResponse,
            response,
          ),
          input.requestId,
        ),
        runId: response.runId,
        disposition: response.started
          ? ('started' as const)
          : ('reused' as const),
      };
    }),
    read(nexus.describe, async ({ longPollToken, ...input }) => {
      const raw = normalizeMessage(
        service.DescribeNexusOperationExecutionResponse,
        await standalone(nexus.describe.descriptor.id, () =>
          rpc.describeNexusOperationExecution({
            ...input,
            longPollToken: token(longPollToken),
          }),
        ),
      );
      if (raw.runId !== input.runId)
        throw new Error('Nexus describe returned a different execution');
      const {
        result: _result,
        failure: _failure,
        input: payload,
        ...fields
      } = raw;
      const { lastAttemptFailure, ...info } = wireRecordSchema.parse(raw.info);
      return nexus.describe.output.parse({
        ...fields,
        info: inspectNexusInformation(info),
        input: input.includeInput ? payload : undefined,
        outcome: input.includeOutcome ? observedNexusOutcome(raw) : undefined,
        lastAttemptFailure:
          lastAttemptFailure === undefined
            ? undefined
            : inspectFailure(wireRecordSchema.parse(lastAttemptFailure)),
        completionCallbacks: raw.completionCallbacks ?? [],
      });
    }),
    read(nexus.result, async (input) => {
      const raw = normalizeMessage(
        service.PollNexusOperationExecutionResponse,
        await standalone(nexus.result.descriptor.id, () =>
          rpc.pollNexusOperationExecution({
            ...input,
            waitStage:
              api.enums.v1.NexusOperationWaitStage
                .NEXUS_OPERATION_WAIT_STAGE_CLOSED,
          }),
        ),
      );
      const outcome = observedNexusOutcome(raw);
      if (raw.runId && raw.runId !== input.runId)
        throw new Error('Nexus poll returned a different execution');
      return nexus.result.output.parse({
        runId: input.runId,
        waitStage: raw.waitStage ?? 0,
        operationToken: raw.operationToken || undefined,
        propagatedNexusSerializationContext:
          raw.propagatedNexusSerializationContext,
        ...(outcome === undefined
          ? { state: 'pending' }
          : { state: 'completed', outcome }),
      });
    }),
    read(nexus.count, async (input) =>
      inspectVisibilityCount(
        normalizeMessage(
          service.CountNexusOperationExecutionsResponse,
          await standalone(nexus.count.descriptor.id, () =>
            rpc.countNexusOperationExecutions(input),
          ),
        ),
      ),
    ),
    page(nexus.list, async ({ cursor: continuation, ...input }) => {
      const response = await standalone(nexus.list.descriptor.id, () =>
        rpc.listNexusOperationExecutions({
          ...input,
          nextPageToken: token(continuation),
        }),
      );
      const schema = api.nexus.v1.NexusOperationExecutionListInfo;
      return {
        entries: response.operations.map((entry) =>
          inspectNexusSummary(normalizeMessage(schema, schema.create(entry))),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(
          service.ListNexusOperationExecutionsResponse,
          response,
        ),
      };
    }),
    command(nexus.cancel, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.RequestCancelNexusOperationExecutionResponse,
          await standalone(nexus.cancel.descriptor.id, () =>
            send(() =>
              rpc.requestCancelNexusOperationExecution({ ...input, identity }),
            ),
          ),
        ),
        input.requestId,
      ),
    ),
    command(nexus.terminate, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.TerminateNexusOperationExecutionResponse,
          await standalone(nexus.terminate.descriptor.id, () =>
            send(() =>
              rpc.terminateNexusOperationExecution({ ...input, identity }),
            ),
          ),
        ),
        input.requestId,
      ),
    ),
    command(nexus.delete, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.DeleteNexusOperationExecutionResponse,
          await standalone(nexus.delete.descriptor.id, () =>
            send(() => rpc.deleteNexusOperationExecution(input)),
          ),
        ),
      ),
    ),
  ];
}

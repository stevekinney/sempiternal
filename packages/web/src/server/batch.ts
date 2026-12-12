import { workflowControlOperations } from '../operations/workflow-controls.js';
import { wireRecordSchema } from '../wire.js';
import { z } from 'zod';
import {
  inspectBatchState,
  inspectBatchExecution,
  inspectBatchSummary,
} from '../administration-information.js';
import proto from '@temporalio/proto';
import { activityOperations } from '../operations/activities.js';
import { batchOperations as batch } from '../operations/administration.js';
import { TemporalOperationError } from '../protocol.js';
import { workflowOperations } from '../workflow.js';
import type { TemporalConnection } from './connection.js';
import { createPayloadEncoder } from './data-converter.js';
import { normalizeMessage } from './protobuf.js';
import { accepted, createRpcAdapters, cursor, token } from './rpc.js';
import type { CallContext } from './execute.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;

function rejectActivitySignal(): never {
  throw new TemporalOperationError({
    operationId: batch.start.descriptor.id,
    code: 'INVALID_INPUT',
    message: 'A batch signals Workflows, not Standalone Activities.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });
}

export async function authorizeBatchTargets(
  { target, action, ...input }: z.output<typeof batch.start.input>,
  context: CallContext,
) {
  const activityCommands = {
    cancel: activityOperations.requestCancellation,
    terminate: activityOperations.terminate,
    delete: activityOperations.delete,
  };
  const workflowCommands = {
    cancel: workflowOperations.requestCancellation,
    terminate: workflowOperations.terminate,
    delete: workflowControlOperations.delete,
    signal: workflowOperations.signal,
  };
  if ('executions' in target) {
    for (const execution of target.executions) {
      if (
        execution.namespace !== input.namespace ||
        execution.connectionId !== context.request.scope.connectionId
      ) {
        throw new TemporalOperationError({
          operationId: batch.start.descriptor.id,
          code: 'INVALID_INPUT',
          message:
            'Batch targets must share the authorized namespace and connection.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      }
      const executionOperation =
        execution.kind === 'activity-execution'
          ? action === 'signal'
            ? undefined
            : activityCommands[action]
          : workflowCommands[action];
      if (!executionOperation)
        throw new TemporalOperationError({
          operationId: batch.start.descriptor.id,
          code: 'INVALID_INPUT',
          message: 'A batch signals Workflows, not Standalone Activities.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      await context.checkAuthorization(
        executionOperation.descriptor,
        execution,
        { execution, action, ...input },
      );
    }
  }
}

export function createBatchOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  identity: string,
  encode: ReturnType<typeof createPayloadEncoder>,
) {
  const { read, page, command } = createRpcAdapters(connection);

  return [
    read(batch.describe, async (input) => {
      const response = await rpc.describeBatchOperation(input);
      const observation = normalizeMessage(
        service.DescribeBatchOperationResponse,
        response,
      );
      if (response.query && response.executions?.length)
        throw new Error(
          'DescribeBatchOperation returned both a query and exact executions',
        );
      const target = response.query
        ? { type: 'query', query: response.query }
        : response.executions?.length
          ? {
              type: 'exact',
              executions: z
                .array(wireRecordSchema)
                .parse(observation.executions)
                .map(inspectBatchExecution),
            }
          : { type: 'unreported' };
      return batch.describe.output.parse({
        target,
        observation,
        jobId: response.jobId,
        ...inspectBatchState(response.state),
        totalOperationCount: observation.totalOperationCount ?? '0',
        completeOperationCount: observation.completeOperationCount ?? '0',
        failureOperationCount: observation.failureOperationCount ?? '0',
      });
    }),
    page(batch.list, async ({ cursor: continuation, ...input }) => {
      const response = await rpc.listBatchOperations({
        ...input,
        nextPageToken: token(continuation),
      });
      const schema = api.batch.v1.BatchOperationInfo;
      return {
        entries: response.operationInfo.map((entry) =>
          inspectBatchSummary(normalizeMessage(schema, schema.create(entry))),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(
          service.ListBatchOperationsResponse,
          response,
        ),
      };
    }),
    command(
      batch.start,
      async ({ target, action, signal, ...input }, context, send) => {
        const activityBatch =
          target.type === 'exact-activities' ||
          target.type === 'activity-query';
        await authorizeBatchTargets(
          { target, action, signal, ...input },
          context,
        );
        const details = { identity, reason: input.reason };
        const activityFields = {
          cancel: { cancelActivitiesOperation: details },
          terminate: { terminateActivitiesOperation: details },
          delete: { deleteActivitiesOperation: { identity } },
        };
        const workflowFields = {
          cancel: { cancellationOperation: { identity } },
          terminate: { terminationOperation: { identity } },
          delete: { deletionOperation: { identity } },
          signal: {
            signalOperation: {
              identity,
              signal: signal?.name,
              input: signal?.input ? await encode(signal.input) : undefined,
            },
          },
        };
        const response = await send(async () => {
          const request = {
            ...input,
            ...(activityBatch
              ? action === 'signal'
                ? rejectActivitySignal()
                : activityFields[action]
              : workflowFields[action]),
            ...('query' in target
              ? { visibilityQuery: target.query }
              : target.type === 'exact'
                ? {
                    // This field carries exact Workflow Run IDs on both supported releases.
                    executions: target.executions.map(
                      ({ workflowId, runId }) => ({
                        workflowId,
                        runId,
                      }),
                    ),
                  }
                : {
                    targetExecutions: target.executions.map(
                      ({ activityId, runId }) => ({
                        type: api.enums.v1.ExecutionType
                          .EXECUTION_TYPE_ACTIVITY,
                        businessId: activityId,
                        runId,
                      }),
                    ),
                  }),
          };
          try {
            return await rpc.startBatchOperation(request);
          } catch (error) {
            if (
              activityBatch &&
              error &&
              typeof error === 'object' &&
              'code' in error &&
              error.code === 3 &&
              'details' in error &&
              typeof error.details === 'string' &&
              /^The operation type \*workflowservice\.StartBatchOperationRequest_(Cancel|Terminate|Delete)ActivitiesOperation is not supported for this namespace$/.test(
                error.details,
              )
            ) {
              throw new TemporalOperationError({
                code: 'DISABLED',
                operationId: batch.start.descriptor.id,
                message:
                  'Standalone Activity batch commands are disabled in this namespace.',
                grpcCode: 3,
                retry: 'do-not-retry',
                outcome: 'rejected',
              });
            }
            throw error;
          }
        });
        return accepted(
          normalizeMessage(service.StartBatchOperationResponse, response),
        );
      },
    ),
    command(batch.stop, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.StopBatchOperationResponse,
          await send(() => rpc.stopBatchOperation({ ...input, identity })),
        ),
      ),
    ),
  ];
}

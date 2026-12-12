import { ApplicationFailure } from '@temporalio/common';
import type { DataConverter } from '@temporalio/common';
import {
  encodeErrorToFailure,
  loadDataConverter,
} from '@temporalio/common/internal/internal-non-workflow';
import proto from '@temporalio/proto';
import { activityOperations as activity } from '../operations/activities.js';
import type { OperationDescriptor, OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import type { TemporalConnection } from './connection.js';
import { createPayloadEncoder } from './data-converter.js';
import type { CallContext } from './execute.js';
import { normalizeMessage } from './protobuf.js';
import { accepted, createRpcAdapters, token } from './rpc.js';

const service = proto.temporal.api.workflowservice.v1;
type Attachment = OperationInput<typeof activity.completeAttached>['target'];
type TokenTarget = Extract<Attachment, { addressing: 'token' }>;

export type ActivityAdapterOptions = {
  identity: string;
  dataConverter?: DataConverter;
  /** Validate the token against a trusted grant scoped to the principal, namespace, connection, and operation. */
  authorizeActivityToken?: (
    target: TokenTarget,
    operation: OperationDescriptor,
    context: CallContext,
  ) => boolean | Promise<boolean>;
};

export function createAttachedActivityOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  options: ActivityAdapterOptions,
) {
  const { command } = createRpcAdapters(connection);
  const { identity } = options;
  const encode = createPayloadEncoder(options.dataConverter);
  const converter = loadDataConverter(options.dataConverter);
  const addressing = (
    target: Extract<Attachment, { addressing: 'identity' }>,
  ) => ({
    namespace: target.execution.namespace,
    workflowId: target.execution.workflowId,
    runId: target.execution.runId,
    activityId: target.activityId,
    identity,
  });
  const serialization = (target: Attachment) =>
    target.addressing === 'identity'
      ? { type: 'activity' as const, isLocal: false, ...addressing(target) }
      : undefined;

  const tokenAccess = async (
    target: Attachment,
    operation: OperationDescriptor,
    context: CallContext,
  ) => {
    if (
      target.addressing === 'token' &&
      (await options.authorizeActivityToken?.(target, operation, context)) !==
        true
    ) {
      throw new TemporalOperationError({
        code: 'FORBIDDEN',
        operationId: operation.id,
        message: 'The Activity task token is outside the authorized scope.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      });
    }
  };

  return [
    command(
      activity.heartbeatAttached,
      async ({ target, details: input }, context, send) => {
        await tokenAccess(
          target,
          activity.heartbeatAttached.descriptor,
          context,
        );
        const details = await encode(input, serialization(target));
        const observation =
          target.addressing === 'identity'
            ? normalizeMessage(
                service.RecordActivityTaskHeartbeatByIdResponse,
                await send(() =>
                  rpc.recordActivityTaskHeartbeatById({
                    ...addressing(target),
                    details,
                  }),
                ),
              )
            : normalizeMessage(
                service.RecordActivityTaskHeartbeatResponse,
                await send(() =>
                  rpc.recordActivityTaskHeartbeat({
                    namespace: target.namespace,
                    taskToken: token(target.taskToken),
                    details,
                    identity,
                  }),
                ),
              );
        return accepted(observation);
      },
    ),
    command(
      activity.completeAttached,
      async ({ target, result: input }, context, send) => {
        await tokenAccess(
          target,
          activity.completeAttached.descriptor,
          context,
        );
        const result = await encode(input, serialization(target));
        const observation =
          target.addressing === 'identity'
            ? normalizeMessage(
                service.RespondActivityTaskCompletedByIdResponse,
                await send(() =>
                  rpc.respondActivityTaskCompletedById({
                    ...addressing(target),
                    result,
                  }),
                ),
              )
            : normalizeMessage(
                service.RespondActivityTaskCompletedResponse,
                await send(() =>
                  rpc.respondActivityTaskCompleted({
                    namespace: target.namespace,
                    taskToken: token(target.taskToken),
                    result,
                    identity,
                  }),
                ),
              );
        return accepted(observation);
      },
    ),

    command(
      activity.failAttached,
      async ({ target, failure: input }, context, send) => {
        await tokenAccess(target, activity.failAttached.descriptor, context);
        const error = ApplicationFailure.create(input);
        error.stack = undefined;
        const failure = await encodeErrorToFailure(
          converter,
          error,
          serialization(target),
        );
        const observation =
          target.addressing === 'identity'
            ? normalizeMessage(
                service.RespondActivityTaskFailedByIdResponse,
                await send(() =>
                  rpc.respondActivityTaskFailedById({
                    ...addressing(target),
                    failure,
                  }),
                ),
              )
            : normalizeMessage(
                service.RespondActivityTaskFailedResponse,
                await send(() =>
                  rpc.respondActivityTaskFailed({
                    namespace: target.namespace,
                    taskToken: token(target.taskToken),
                    identity,
                    failure,
                  }),
                ),
              );
        return accepted(observation);
      },
    ),
    command(
      activity.reportAttachedCancellation,
      async ({ target, details: input }, context, send) => {
        await tokenAccess(
          target,
          activity.reportAttachedCancellation.descriptor,
          context,
        );
        const details = await encode(input, serialization(target));
        const observation =
          target.addressing === 'identity'
            ? normalizeMessage(
                service.RespondActivityTaskCanceledByIdResponse,
                await send(() =>
                  rpc.respondActivityTaskCanceledById({
                    ...addressing(target),
                    details,
                  }),
                ),
              )
            : normalizeMessage(
                service.RespondActivityTaskCanceledResponse,
                await send(() =>
                  rpc.respondActivityTaskCanceled({
                    namespace: target.namespace,
                    taskToken: token(target.taskToken),
                    identity,
                    details,
                  }),
                ),
              );
        return accepted(observation);
      },
    ),
  ];
}

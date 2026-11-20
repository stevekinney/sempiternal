import { inspectAppliedActivityOptions } from '../execution-information.js';
import proto from '@temporalio/proto';
import { activityOperations as activity } from '../operations/activities.js';
import type { OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import type { TemporalConnection } from './connection.js';
import { normalizeMessage } from './protobuf.js';
import { accepted, createRpcAdapters, toDuration } from './rpc.js';

const service = proto.temporal.api.workflowservice.v1;

export function toActivityRetryPolicy(
  input?: OperationInput<typeof activity.start>['retryPolicy'],
) {
  if (!input) return undefined;
  const { initialInterval, maximumInterval, ...policy } = input;
  return {
    ...policy,
    initialInterval: toDuration(initialInterval),
    maximumInterval: toDuration(maximumInterval),
  };
}

function optionUpdate(
  change: OperationInput<typeof activity.updateOptions>['change'],
) {
  if (change.kind === 'restore-original') return { restoreOriginal: true };
  const input = change.options;
  const fields = [
    ['task_queue.name', input.taskQueue],
    ['schedule_to_close_timeout', input.scheduleToCloseTimeout],
    ['schedule_to_start_timeout', input.scheduleToStartTimeout],
    ['start_to_close_timeout', input.startToCloseTimeout],
    ['heartbeat_timeout', input.heartbeatTimeout],
    ['start_delay', input.startDelay],
    ['retry_policy', input.retryPolicy],
    ['priority', input.priority],
  ];
  return {
    activityOptions: {
      taskQueue:
        input.taskQueue === undefined ? undefined : { name: input.taskQueue },
      scheduleToCloseTimeout: toDuration(input.scheduleToCloseTimeout),
      scheduleToStartTimeout: toDuration(input.scheduleToStartTimeout),
      startToCloseTimeout: toDuration(input.startToCloseTimeout),
      heartbeatTimeout: toDuration(input.heartbeatTimeout),
      startDelay: toDuration(input.startDelay),
      retryPolicy: toActivityRetryPolicy(input.retryPolicy),
      priority: input.priority,
    },
    updateMask: {
      paths: fields.flatMap(([path, value]) =>
        typeof path === 'string' && value !== undefined ? [path] : [],
      ),
    },
  };
}

/** The pinned server reports disabled standalone operator configuration as gRPC Unimplemented. */
async function standaloneOperator<T>(
  operationId: string,
  dispatch: () => Promise<T>,
) {
  try {
    return await dispatch();
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 12 &&
      'details' in error &&
      (error.details === 'Standalone activity operator commands are disabled' ||
        error.details === 'Standalone activity is disabled')
    ) {
      throw new TemporalOperationError({
        code: 'DISABLED',
        operationId,
        message: 'The Activity operator command is disabled in this namespace.',
        grpcCode: 12,
        outcome: 'rejected',
        retry: 'do-not-retry',
      });
    }
    throw error;
  }
}

export function createActivityControlOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  identity: string,
) {
  const { command } = createRpcAdapters(connection);
  return [
    command(activity.pause, async (input, _, send) => {
      const response = await standaloneOperator(
        activity.pause.descriptor.id,
        () => send(() => rpc.pauseActivityExecution({ ...input, identity })),
      );
      return accepted(
        normalizeMessage(service.PauseActivityExecutionResponse, response),
        input.requestId,
      );
    }),
    command(activity.resume, async ({ jitter, ...input }, _, send) => {
      const response = await standaloneOperator(
        activity.resume.descriptor.id,
        () =>
          send(() =>
            rpc.unpauseActivityExecution({
              ...input,
              identity,
              jitter: toDuration(jitter),
            }),
          ),
      );
      return accepted(
        normalizeMessage(service.UnpauseActivityExecutionResponse, response),
        input.requestId,
      );
    }),
    command(activity.reset, async ({ jitter, ...input }, _, send) => {
      const response = await standaloneOperator(
        activity.reset.descriptor.id,
        () =>
          send(() =>
            rpc.resetActivityExecution({
              ...input,
              identity,
              jitter: toDuration(jitter),
            }),
          ),
      );
      return accepted(
        normalizeMessage(service.ResetActivityExecutionResponse, response),
        input.requestId,
      );
    }),
    command(activity.updateOptions, async ({ change, ...input }, _, send) => {
      const response = await standaloneOperator(
        activity.updateOptions.descriptor.id,
        () =>
          send(() =>
            rpc.updateActivityExecutionOptions({
              ...input,
              identity,
              ...optionUpdate(change),
            }),
          ),
      );
      const observation = normalizeMessage(
        service.UpdateActivityExecutionOptionsResponse,
        response,
      );
      return {
        ...accepted(observation, input.requestId),
        appliedOptions: inspectAppliedActivityOptions(
          observation.activityOptions,
        ),
      };
    }),
    command(
      activity.pauseAttached,
      async ({ execution, activityId, reason, requestId }, _, send) => {
        const response = await send(() =>
          rpc.pauseActivity({
            namespace: execution.namespace,
            execution,
            id: activityId,
            reason,
            requestId,
            identity,
          }),
        );
        return accepted(
          normalizeMessage(service.PauseActivityResponse, response),
          requestId,
        );
      },
    ),
    command(
      activity.resumeAttached,
      async ({ execution, activityId, jitter, ...input }, _, send) => {
        const response = await send(() =>
          rpc.unpauseActivity({
            ...input,
            namespace: execution.namespace,
            execution,
            id: activityId,
            identity,
            jitter: toDuration(jitter),
          }),
        );
        return accepted(
          normalizeMessage(service.UnpauseActivityResponse, response),
        );
      },
    ),
    command(
      activity.resetAttached,
      async ({ execution, activityId, jitter, ...input }, _, send) => {
        const response = await send(() =>
          rpc.resetActivity({
            ...input,
            namespace: execution.namespace,
            execution,
            id: activityId,
            identity,
            jitter: toDuration(jitter),
          }),
        );
        return accepted(
          normalizeMessage(service.ResetActivityResponse, response),
        );
      },
    ),
    command(
      activity.updateAttachedOptions,
      async ({ execution, activityId, change }, _, send) => {
        // Workflow-attached activities use the history service's exact-ID selector.
        const response = await send(() =>
          rpc.updateActivityOptions({
            namespace: execution.namespace,
            execution,
            id: activityId,
            identity,
            ...optionUpdate(change),
          }),
        );
        const observation = normalizeMessage(
          service.UpdateActivityOptionsResponse,
          response,
        );
        return {
          ...accepted(observation),
          appliedOptions: inspectAppliedActivityOptions(
            observation.activityOptions,
          ),
        };
      },
    ),
  ];
}

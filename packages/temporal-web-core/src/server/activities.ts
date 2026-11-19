import type { DataConverter } from '@temporalio/common';
import proto from '@temporalio/proto';
import { activityOperations as activity } from '../operations/activities.js';
import type { OperationInput } from '../operation.js';
import type { TemporalConnection } from './connection.js';
import { createPayloadEncoder } from './data-converter.js';
import { normalizeMessage } from './protobuf.js';
import {
  accepted,
  createRpcAdapters,
  cursor,
  toDuration,
  token,
} from './rpc.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
type Attachment = OperationInput<typeof activity.completeAttached>['target'];

export function createActivityOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  options: {
    identity: string;
    dataConverter?: DataConverter;
  },
) {
  const { read, page, command } = createRpcAdapters(connection);
  const { identity } = options;
  const encode = createPayloadEncoder(options.dataConverter);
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

  return [
    command(activity.start, async (input, _, send) => {
      const conflict = { fail: 1, 'use-existing': 2 } as const;
      const reuse = {
        'allow-duplicate': 1,
        'allow-duplicate-failed-only': 2,
        'reject-duplicate': 3,
      } as const;
      const payloads = await encode(input.arguments, {
        type: 'activity',
        namespace: input.namespace,
        activityId: input.activityId,
        isLocal: false,
      });
      const response = await send(() =>
        rpc.startActivityExecution({
          namespace: input.namespace,
          activityId: input.activityId,
          requestId: input.requestId,
          identity,
          activityType: { name: input.activityType },
          taskQueue: { name: input.taskQueue },
          input: payloads,
          startDelay: toDuration(input.startDelay),
          scheduleToCloseTimeout: toDuration(input.scheduleToCloseTimeout),
          startToCloseTimeout: toDuration(input.startToCloseTimeout),
          heartbeatTimeout: toDuration(input.heartbeatTimeout),
          idConflictPolicy:
            (input.conflictPolicy && conflict[input.conflictPolicy]) ||
            undefined,
          idReusePolicy:
            (input.reusePolicy && reuse[input.reusePolicy]) || undefined,
        }),
      );
      return {
        ...accepted(
          normalizeMessage(service.StartActivityExecutionResponse, response),
          input.requestId,
        ),
        runId: response.runId,
      };
    }),
    read(activity.describe, async (input) =>
      normalizeMessage(
        service.DescribeActivityExecutionResponse,
        await rpc.describeActivityExecution({
          ...input,
          includeHeartbeatDetails: true,
          includeLastFailure: true,
        }),
      ),
    ),
    read(activity.result, async (input) =>
      normalizeMessage(
        service.PollActivityExecutionResponse,
        await rpc.pollActivityExecution(input),
      ),
    ),
    read(activity.count, async (input) =>
      normalizeMessage(
        service.CountActivityExecutionsResponse,
        await rpc.countActivityExecutions(input),
      ),
    ),
    page(activity.list, async ({ cursor: continuation, ...input }) => {
      const response = await rpc.listActivityExecutions({
        ...input,
        nextPageToken: token(continuation),
      });
      const schema = api.activity.v1.ActivityExecutionListInfo;
      return {
        entries: response.executions.map((entry) =>
          normalizeMessage(schema, schema.create(entry)),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(
          service.ListActivityExecutionsResponse,
          response,
        ),
      };
    }),
    command(activity.requestCancellation, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.RequestCancelActivityExecutionResponse,
          await send(() =>
            rpc.requestCancelActivityExecution({ ...input, identity }),
          ),
        ),
        input.requestId,
      ),
    ),
    command(activity.terminate, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.TerminateActivityExecutionResponse,
          await send(() =>
            rpc.terminateActivityExecution({ ...input, identity }),
          ),
        ),
        input.requestId,
      ),
    ),
    command(activity.delete, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.DeleteActivityExecutionResponse,
          await send(() => rpc.deleteActivityExecution(input)),
        ),
      ),
    ),
    command(
      activity.heartbeatAttached,
      async ({ target, details: input }, _, send) => {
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
      async ({ target, result: input }, _, send) => {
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
  ];
}

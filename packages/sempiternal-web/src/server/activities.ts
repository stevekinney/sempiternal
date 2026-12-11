import { inspectActivitySummary } from '../execution-information.js';
import { inspectActivityInformation } from '../execution-information.js';
import { inspectVisibilityCount } from '../visibility.js';
import proto from '@temporalio/proto';
import { inspectFailure } from '../failure.js';
import { inspectPayloadsOutcome } from '../execution-outcome.js';
import { activityOperations as activity } from '../operations/activities.js';
import { wireRecordSchema } from '../wire.js';
import type { WireRecord } from '../wire.js';
import type { TemporalConnection } from './connection.js';
import {
  createActivityControlOperations,
  toActivityRetryPolicy,
} from './activity-controls.js';
import { createAttachedActivityOperations } from './attached-activity-completion.js';
import type { ActivityAdapterOptions } from './attached-activity-completion.js';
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
function observedActivityOutcome(outcome: WireRecord['outcome'] | undefined) {
  const variant =
    outcome === undefined ? undefined : wireRecordSchema.parse(outcome);
  return {
    outcome:
      variant === undefined
        ? undefined
        : inspectPayloadsOutcome(variant, 'result'),
    retryState: variant?.retryState,
  };
}
export function createActivityOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  options: ActivityAdapterOptions,
) {
  const { read, page, command } = createRpcAdapters(connection);
  const { identity } = options;
  const encode = createPayloadEncoder(options.dataConverter);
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
          scheduleToStartTimeout: toDuration(input.scheduleToStartTimeout),
          retryPolicy: toActivityRetryPolicy(input.retryPolicy),
          priority: input.priority,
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
        disposition: response.started
          ? ('started' as const)
          : ('reused' as const),
      };
    }),
    read(activity.describe, async ({ longPollToken, ...input }) => {
      const raw = normalizeMessage(
        service.DescribeActivityExecutionResponse,
        await rpc.describeActivityExecution({
          ...input,
          longPollToken: token(longPollToken),
        }),
      );
      const { outcome, input: argumentsMessage, ...fields } = raw;
      const { heartbeatDetails, lastFailure, ...info } = wireRecordSchema.parse(
        raw.info,
      );
      if (raw.runId !== input.runId)
        throw new Error('Activity describe returned a different execution');
      const payloads = (value: WireRecord['payloads'] | undefined) =>
        value === undefined
          ? []
          : (wireRecordSchema.parse(value).payloads ?? []);
      return activity.describe.output.parse({
        ...fields,
        info: inspectActivityInformation(info),
        ...(input.includeOutcome ? observedActivityOutcome(outcome) : {}),
        input: input.includeInput ? payloads(argumentsMessage) : undefined,
        heartbeatDetails:
          input.includeHeartbeatDetails && heartbeatDetails !== undefined
            ? payloads(heartbeatDetails)
            : undefined,
        lastFailure:
          input.includeLastFailure && lastFailure !== undefined
            ? inspectFailure(wireRecordSchema.parse(lastFailure))
            : undefined,
        callbacks: raw.callbacks ?? [],
      });
    }),
    read(activity.result, async (input) => {
      const raw = normalizeMessage(
        service.PollActivityExecutionResponse,
        await rpc.pollActivityExecution(input),
      );
      const { outcome, retryState } = observedActivityOutcome(raw.outcome);
      if (raw.runId && raw.runId !== input.runId)
        throw new Error('Activity poll returned a different execution');
      return activity.result.output.parse({
        runId: input.runId,
        retryState,
        propagatedNexusSerializationContext:
          raw.propagatedNexusSerializationContext,
        ...(outcome === undefined
          ? { state: 'pending' }
          : { state: 'completed', outcome }),
      });
    }),
    read(activity.count, async (input) =>
      inspectVisibilityCount(
        normalizeMessage(
          service.CountActivityExecutionsResponse,
          await rpc.countActivityExecutions(input),
        ),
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
          inspectActivitySummary(
            normalizeMessage(schema, schema.create(entry)),
          ),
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
    ...createActivityControlOperations(
      { connection, workflowService: rpc },
      identity,
    ),
    ...createAttachedActivityOperations(
      { connection, workflowService: rpc },
      options,
    ),
  ];
}

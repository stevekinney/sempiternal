import { z } from 'zod';
import { runIdSchema } from './references.js';
import { inspectFailure, temporalFailureSchema } from './failure.js';
import { inspectTemporalLink, temporalLinkSchema } from './links.js';
import {
  eventIdSchema,
  preciseTimeSchema,
  wireRecordSchema,
  type WireRecord,
  type WireValue,
} from './wire.js';

export function namedCode<const Names extends readonly [string, ...string[]]>(
  names: Names,
) {
  const schema = z.enum([...names, 'unknown']);
  return {
    schema,
    inspect(value: unknown) {
      const code = z
        .number()
        .int()
        .parse(value ?? 0);
      return { name: schema.parse(names[code] ?? 'unknown'), code };
    },
  };
}

const workflowStatus = namedCode([
  'unspecified',
  'running',
  'completed',
  'failed',
  'canceled',
  'terminated',
  'continued-as-new',
  'timed-out',
  'paused',
]);
const activityStatus = namedCode([
  'unspecified',
  'running',
  'completed',
  'failed',
  'canceled',
  'terminated',
  'timed-out',
  'paused',
]);
const activityState = namedCode([
  'unspecified',
  'scheduled',
  'started',
  'cancel-requested',
  'paused',
  'pause-requested',
]);
const nexusStatus = namedCode([
  'unspecified',
  'running',
  'completed',
  'failed',
  'canceled',
  'terminated',
  'timed-out',
]);
const nexusState = namedCode([
  'unspecified',
  'scheduled',
  'backing-off',
  'started',
  'blocked',
]);
const nexusCancellationState = namedCode([
  'unspecified',
  'scheduled',
  'backing-off',
  'succeeded',
  'failed',
  'timed-out',
  'blocked',
]);

const code = z.number().int();
export const workflowStatusFields = {
  status: workflowStatus.schema,
  statusCode: code,
};
export function inspectWorkflowStatus(value?: number | null) {
  const { name, code } = workflowStatus.inspect(value);
  return { status: name, statusCode: code };
}

export function inspectTime(value: WireValue | undefined) {
  if (value === undefined) return undefined;
  const raw = wireRecordSchema.parse(value);
  return preciseTimeSchema.parse({
    seconds: raw.seconds ?? '0',
    nanos: raw.nanos ?? 0,
  });
}

export const activityInformationSchema = z.strictObject({
  status: activityStatus.schema,
  statusCode: code,
  runState: activityState.schema,
  runStateCode: code,
  attempt: code.nonnegative(),
  startDelay: preciseTimeSchema.optional(),
  observation: wireRecordSchema,
});

export function inspectActivityInformation(observation: WireRecord) {
  const status = activityStatus.inspect(observation.status);
  const state = activityState.inspect(observation.runState);
  return activityInformationSchema.parse({
    status: status.name,
    statusCode: status.code,
    runState: state.name,
    runStateCode: state.code,
    attempt: observation.attempt ?? 0,
    startDelay: inspectTime(observation.startDelay),
    observation,
  });
}

const nexusCancellationSchema = z.strictObject({
  state: nexusCancellationState.schema,
  stateCode: code,
  attempt: code.nonnegative(),
  lastFailure: temporalFailureSchema.optional(),
  observation: wireRecordSchema,
});

function inspectNexusCancellation(value: WireValue | undefined) {
  if (value === undefined) return undefined;
  const observation = wireRecordSchema.parse(value);
  const state = nexusCancellationState.inspect(observation.state);
  return nexusCancellationSchema.parse({
    state: state.name,
    stateCode: state.code,
    attempt: observation.attempt ?? 0,
    lastFailure:
      observation.lastAttemptFailure === undefined
        ? undefined
        : inspectFailure(
            wireRecordSchema.parse(observation.lastAttemptFailure),
          ),
    observation,
  });
}

const nexusProgress = {
  state: nexusState.schema,
  stateCode: code,
  operationToken: z.string().min(1).optional(),
  cancellationInfo: nexusCancellationSchema.optional(),
  lastAttemptFailure: temporalFailureSchema.optional(),
  links: z.array(temporalLinkSchema),
  observation: wireRecordSchema,
};
export const pendingNexusInformationSchema = z.strictObject(nexusProgress);
export const nexusInformationSchema = z.strictObject({
  ...nexusProgress,
  status: nexusStatus.schema,
  statusCode: code,
  scheduleToStartTimeout: preciseTimeSchema.optional(),
});

export function inspectPendingNexusInformation(observation: WireRecord) {
  const state = nexusState.inspect(observation.state);
  return pendingNexusInformationSchema.parse({
    state: state.name,
    stateCode: state.code,
    operationToken: observation.operationToken || undefined,
    cancellationInfo: inspectNexusCancellation(observation.cancellationInfo),
    lastAttemptFailure:
      observation.lastAttemptFailure === undefined
        ? undefined
        : inspectFailure(
            wireRecordSchema.parse(observation.lastAttemptFailure),
          ),
    links: z
      .array(wireRecordSchema)
      .parse(observation.links ?? [])
      .map(inspectTemporalLink),
    observation,
  });
}

export function inspectNexusInformation(observation: WireRecord) {
  const status = nexusStatus.inspect(observation.status);
  return nexusInformationSchema.parse({
    ...inspectPendingNexusInformation(observation),
    status: status.name,
    statusCode: status.code,
    scheduleToStartTimeout: inspectTime(observation.scheduleToStartTimeout),
  });
}

const summary = {
  runId: runIdSchema,
  scheduledAt: preciseTimeSchema.optional(),
  closedAt: preciseTimeSchema.optional(),
  observation: wireRecordSchema,
};

export const activitySummarySchema = z.strictObject({
  ...summary,
  activityId: z.string().min(1),
  activityType: z.string().optional(),
  taskQueue: z.string().optional(),
  status: activityStatus.schema,
  statusCode: code,
});
export const nexusSummarySchema = z.strictObject({
  ...summary,
  operationId: z.string().min(1),
  endpoint: z.string().optional(),
  service: z.string().optional(),
  operation: z.string().optional(),
  status: nexusStatus.schema,
  statusCode: code,
});

export function inspectActivitySummary(observation: WireRecord) {
  const status = activityStatus.inspect(observation.status);
  return activitySummarySchema.parse({
    activityId: observation.activityId,
    runId: observation.runId,
    activityType: wireRecordSchema.parse(observation.activityType ?? {}).name,
    taskQueue: observation.taskQueue,
    status: status.name,
    statusCode: status.code,
    scheduledAt: inspectTime(observation.scheduleTime),
    closedAt: inspectTime(observation.closeTime),
    observation,
  });
}
export function inspectNexusSummary(observation: WireRecord) {
  const status = nexusStatus.inspect(observation.status);
  const { operationId, runId, endpoint, service, operation } = observation;
  return nexusSummarySchema.parse({
    operationId,
    runId,
    endpoint,
    service,
    operation,
    status: status.name,
    statusCode: status.code,
    scheduledAt: inspectTime(observation.scheduleTime),
    closedAt: inspectTime(observation.closeTime),
    observation,
  });
}

const activityTimeouts = {
  scheduleToCloseTimeout: preciseTimeSchema.optional(),
  scheduleToStartTimeout: preciseTimeSchema.optional(),
  startToCloseTimeout: preciseTimeSchema.optional(),
  heartbeatTimeout: preciseTimeSchema.optional(),
  startDelay: preciseTimeSchema.optional(),
};
export const appliedActivityOptionsSchema = z.strictObject({
  ...activityTimeouts,
  taskQueue: z.string().optional(),
  retryPolicy: wireRecordSchema.optional(),
  priority: wireRecordSchema.optional(),
});
export function inspectAppliedActivityOptions(value: WireValue | undefined) {
  const raw = wireRecordSchema.parse(value);
  return appliedActivityOptionsSchema.parse({
    ...Object.fromEntries(
      Object.keys(activityTimeouts).map((field) => [
        field,
        inspectTime(raw[field]),
      ]),
    ),
    taskQueue: wireRecordSchema.parse(raw.taskQueue ?? {}).name,
    retryPolicy: raw.retryPolicy,
    priority: raw.priority,
  });
}

const workflowTaskState = namedCode(['unspecified', 'scheduled', 'started']);
const pendingCollection = z.array(wireRecordSchema).default([]);
const childIdentity = z.object({
  workflowId: z.string().min(1),
  runId: runIdSchema,
  workflowTypeName: z.string().optional(),
  initiatedId: eventIdSchema.optional(),
});
export function inspectPendingWork(observation: WireRecord) {
  const stateFields = <const Names extends readonly [string, ...string[]]>(
    source: ReturnType<typeof namedCode<Names>>,
    raw: WireRecord,
  ) => {
    const state = source.inspect(raw.state);
    return {
      state: state.name,
      stateCode: state.code,
      attempt: z
        .number()
        .int()
        .nonnegative()
        .parse(raw.attempt ?? 0),
      scheduledAt: inspectTime(raw.scheduledTime),
      observation: raw,
    };
  };
  const workflowTask = wireRecordSchema
    .optional()
    .parse(observation.pendingWorkflowTask);
  return {
    activities: pendingCollection
      .parse(observation.pendingActivities)
      .map((raw) => ({
        ...stateFields(activityState, raw),
        activityId: z.string().min(1).parse(raw.activityId),
        activityType: z
          .string()
          .optional()
          .parse(wireRecordSchema.parse(raw.activityType ?? {}).name),
        lastFailure:
          raw.lastFailure === undefined
            ? undefined
            : inspectFailure(wireRecordSchema.parse(raw.lastFailure)),
      })),
    children: pendingCollection
      .parse(observation.pendingChildren)
      .map((raw) => childIdentity.parse(raw)),
    workflowTask:
      workflowTask === undefined
        ? undefined
        : {
            ...stateFields(workflowTaskState, workflowTask),
            startedAt: inspectTime(workflowTask.startedTime),
          },
    nexus: pendingCollection
      .parse(observation.pendingNexusOperations)
      .map(inspectPendingNexusInformation),
  };
}

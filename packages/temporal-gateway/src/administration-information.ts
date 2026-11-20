import { z } from 'zod';
import { runIdSchema } from './references.js';
import { decimalSchema } from './wire.js';
import { inspectTime, namedCode } from './execution-information.js';
import {
  preciseTimeSchema,
  wireRecordSchema,
  type WireRecord,
  type WireValue,
} from './wire.js';

const namespaceState = namedCode([
  'unspecified',
  'registered',
  'deprecated',
  'deleted',
]);
const archivalState = namedCode(['unspecified', 'disabled', 'enabled']);
const archival = z.strictObject({
  state: archivalState.schema,
  stateCode: z.number().int(),
  uri: z.string().optional(),
});
function inspectArchival(value: unknown, uri: unknown) {
  const { name, code } = archivalState.inspect(value);
  return archival.parse({
    state: name,
    stateCode: code,
    uri: uri || undefined,
  });
}
export const namespaceDescriptionSchema = z.strictObject({
  namespaceInfo: z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    ownerEmail: z.string(),
    state: namespaceState.schema,
    stateCode: z.number().int(),
  }),
  isGlobal: z.boolean(),
  historyArchival: archival,
  visibilityArchival: archival,
  retention: preciseTimeSchema.optional(),
  observation: wireRecordSchema,
});
export function inspectNamespace(observation: WireRecord) {
  const info = wireRecordSchema.parse(observation.namespaceInfo);
  const config = wireRecordSchema.parse(observation.config ?? {});
  const state = namespaceState.inspect(info.state);
  return namespaceDescriptionSchema.parse({
    namespaceInfo: {
      id: info.id,
      name: info.name,
      description: info.description ?? '',
      ownerEmail: info.ownerEmail ?? '',
      state: state.name,
      stateCode: state.code,
    },
    isGlobal: observation.isGlobalNamespace ?? false,
    historyArchival: inspectArchival(
      config.historyArchivalState,
      config.historyArchivalUri,
    ),
    visibilityArchival: inspectArchival(
      config.visibilityArchivalState,
      config.visibilityArchivalUri,
    ),
    retention: inspectTime(config.workflowExecutionRetentionTtl),
    observation,
  });
}

const batchState = namedCode(['unspecified', 'running', 'completed', 'failed']);
export const batchStateFields = {
  state: batchState.schema,
  stateCode: z.number().int(),
};
export function inspectBatchState(value: unknown) {
  const state = batchState.inspect(value);
  return { state: state.name, stateCode: state.code };
}
export const batchSummarySchema = z.strictObject({
  jobId: z.string().min(1),
  ...batchStateFields,
  startedAt: preciseTimeSchema.optional(),
  closedAt: preciseTimeSchema.optional(),
  observation: wireRecordSchema,
});
export function inspectBatchSummary(observation: WireRecord) {
  return batchSummarySchema.parse({
    jobId: observation.jobId,
    ...inspectBatchState(observation.state),
    startedAt: inspectTime(observation.startTime),
    closedAt: inspectTime(observation.closeTime),
    observation,
  });
}

const unknownVariant = z.strictObject({
  type: z.literal('unknown'),
  observation: wireRecordSchema,
});
export const workflowRuleSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string(),
  visibilityQuery: z.string().optional(),
  expiresAt: preciseTimeSchema.optional(),
  trigger: z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('activity-start'),
      predicate: z.string(),
    }),
    unknownVariant,
  ]),
  actions: z.array(
    z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('pause-activity') }),
      unknownVariant,
    ]),
  ),
  observation: wireRecordSchema,
});
export function inspectWorkflowRule(value: WireValue | undefined) {
  const observation = wireRecordSchema.parse(value);
  const spec = wireRecordSchema.parse(observation.spec);
  const trigger =
    spec.activityStart === undefined
      ? undefined
      : wireRecordSchema.parse(spec.activityStart);
  return workflowRuleSchema.parse({
    id: spec.id,
    description: observation.description ?? '',
    visibilityQuery: spec.visibilityQuery || undefined,
    expiresAt: inspectTime(spec.expirationTime),
    trigger:
      trigger === undefined
        ? { type: 'unknown', observation: spec }
        : { type: 'activity-start', predicate: trigger.predicate ?? '' },
    actions: z
      .array(wireRecordSchema)
      .parse(spec.actions ?? [])
      .map((action) =>
        action.activityPause === undefined
          ? { type: 'unknown', observation: action }
          : { type: 'pause-activity' },
      ),
    observation,
  });
}

const capabilityNames = z.enum([
  'signalAndQueryHeader',
  'internalErrorDifferentiation',
  'activityFailureIncludeHeartbeat',
  'supportsSchedules',
  'encodedFailureAttributes',
  'buildIdBasedVersioning',
  'upsertMemo',
  'eagerWorkflowStart',
  'sdkMetadata',
  'countGroupByExecutionStatus',
  'nexus',
  'serverScaledDeployments',
  'serverScaledProviderCloudRun',
]);
export const systemInformationSchema = z.strictObject({
  serverVersion: z.string(),
  capabilities: z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('unreported') }),
    z.strictObject({
      state: z.literal('reported'),
      flags: z.record(capabilityNames, z.boolean()),
    }),
  ]),
  observation: wireRecordSchema,
});
export function inspectSystemInformation(observation: WireRecord) {
  const raw = wireRecordSchema.optional().parse(observation.capabilities);
  return systemInformationSchema.parse({
    serverVersion: observation.serverVersion ?? '',
    capabilities:
      raw === undefined
        ? { state: 'unreported' }
        : {
            state: 'reported',
            flags: Object.fromEntries(
              capabilityNames.options.map((name) => [name, raw[name] ?? false]),
            ),
          },
    observation,
  });
}

export const clusterInformationSchema = z.strictObject({
  serverVersion: z.string(),
  clusterId: z.string(),
  clusterName: z.string(),
  historyShardCount: z.number().int().nonnegative(),
  persistenceStore: z.string(),
  visibilityStore: z.string(),
  initialFailoverVersion: decimalSchema,
  failoverVersionIncrement: decimalSchema,
  supportedClients: z.record(z.string(), z.string()),
  observation: wireRecordSchema,
});
export function inspectClusterInformation(observation: WireRecord) {
  return clusterInformationSchema.parse({
    serverVersion: observation.serverVersion ?? '',
    clusterId: observation.clusterId ?? '',
    clusterName: observation.clusterName ?? '',
    historyShardCount: observation.historyShardCount ?? 0,
    persistenceStore: observation.persistenceStore ?? '',
    visibilityStore: observation.visibilityStore ?? '',
    initialFailoverVersion: observation.initialFailoverVersion ?? '0',
    failoverVersionIncrement: observation.failoverVersionIncrement ?? '0',
    supportedClients: observation.supportedClients ?? {},
    observation,
  });
}

const servingStatus = namedCode([
  'unknown',
  'serving',
  'not-serving',
  'service-unknown',
]);
export const healthSchema = z.strictObject({
  status: servingStatus.schema,
  statusCode: z.number().int(),
});
export function inspectHealth(value: unknown) {
  const status = servingStatus.inspect(value);
  return healthSchema.parse({ status: status.name, statusCode: status.code });
}

const executionType = namedCode([
  'unspecified',
  'workflow',
  'activity',
  'nexus-operation',
]);
export const batchExecutionSchema = z.strictObject({
  type: executionType.schema,
  typeCode: z.number().int(),
  businessId: z.string().min(1),
  runId: runIdSchema,
});
export function inspectBatchExecution(raw: WireRecord) {
  const { name, code } = executionType.inspect(raw.type);
  return batchExecutionSchema.parse({
    type: name,
    typeCode: code,
    businessId: raw.businessId,
    runId: raw.runId,
  });
}

import { z } from 'zod';
import { deploymentVersion } from './versioning.js';
import {
  base64Schema,
  decimalSchema,
  preciseTimeSchema,
  wireRecordSchema,
  type WireRecord,
  type WireValue,
} from './wire.js';

export const queueSectionSchema = z.enum([
  'pollers',
  'statistics',
  'configuration',
  'routing',
]);

const rate = z.number().nonnegative();
const statistics = z.strictObject({
  approximateBacklogCount: decimalSchema,
  approximateBacklogAge: preciseTimeSchema.optional(),
  tasksAddRate: rate,
  tasksDispatchRate: rate,
  rateLimitingActive: z.boolean(),
  observation: wireRecordSchema,
});
const poller = z.strictObject({
  identity: z.string(),
  lastAccessTime: preciseTimeSchema.optional(),
  ratePerSecond: rate,
  observation: wireRecordSchema,
});
const rateSetting = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('default'),
    metadata: wireRecordSchema.optional(),
  }),
  z.strictObject({
    mode: z.literal('limited'),
    requestsPerSecond: rate,
    metadata: wireRecordSchema.optional(),
  }),
]);
const configuration = z.strictObject({
  queueRateLimit: rateSetting,
  fairnessKeysRateLimitDefault: rateSetting,
  fairnessWeightOverrides: z.record(z.string(), z.number().positive()),
});
const effectiveRate = z.strictObject({
  requestsPerSecond: rate,
  source: z.enum(['api', 'worker', 'system', 'unknown']),
  sourceCode: z.number().int(),
});
const routingTarget = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('unversioned') }),
  z.strictObject({
    type: z.literal('version'),
    deployment: z.string().min(1),
    buildId: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('legacy-version'),
    version: z.string().min(1),
  }),
]);
const percentage = z.number().min(0).max(100);
const routingConfigurationSchema = z.strictObject({
  current: routingTarget,
  ramp: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('inactive') }),
    z.strictObject({
      type: z.literal('active'),
      target: routingTarget,
      percentage: percentage.positive(),
    }),
  ]),
  updatedAt: preciseTimeSchema.optional(),
});
const configurationSection = {
  section: z.literal('configuration'),
  effectiveRateLimit: effectiveRate.optional(),
};
export const taskQueueSectionSchema = z.union([
  z.strictObject({ section: z.literal('pollers'), pollers: z.array(poller) }),
  z.strictObject({
    section: z.literal('statistics'),
    state: z.literal('unreported'),
    byPriority: z.record(z.string(), statistics),
  }),
  z.strictObject({
    section: z.literal('statistics'),
    state: z.literal('reported'),
    statistics,
    byPriority: z.record(z.string(), statistics),
  }),
  z.strictObject({ ...configurationSection, state: z.literal('unreported') }),
  z.strictObject({
    ...configurationSection,
    state: z.literal('reported'),
    configuration,
  }),
  routingConfigurationSchema.extend({ section: z.literal('routing') }),
]);

export type TaskQueueSection<
  Section extends z.infer<typeof queueSectionSchema> = z.infer<
    typeof queueSectionSchema
  >,
> = Extract<z.infer<typeof taskQueueSectionSchema>, { section: Section }>;

export function isTaskQueueSection<
  Section extends z.infer<typeof queueSectionSchema>,
>(
  value: TaskQueueSection,
  section: Section,
): value is TaskQueueSection<Section> {
  return value.section === section;
}

function record(value: WireValue | undefined) {
  return value === undefined ? {} : wireRecordSchema.parse(value);
}

function time(value: WireValue | undefined) {
  if (value === undefined) return undefined;
  const raw = record(value);
  return preciseTimeSchema.parse({
    seconds: raw.seconds ?? '0',
    nanos: raw.nanos ?? 0,
  });
}

export function inspectQueueStatistics(observation: WireRecord) {
  return statistics.parse({
    approximateBacklogCount: observation.approximateBacklogCount ?? '0',
    approximateBacklogAge: time(observation.approximateBacklogAge),
    tasksAddRate: observation.tasksAddRate ?? 0,
    tasksDispatchRate: observation.tasksDispatchRate ?? 0,
    rateLimitingActive: observation.rateLimitingActive ?? false,
    observation,
  });
}

export function inspectQueueStatisticsReport(observation: WireRecord) {
  const byPriority = Object.fromEntries(
    Object.entries(record(observation.statsByPriorityKey)).map(
      ([key, value]) => [
        key,
        inspectQueueStatistics(wireRecordSchema.parse(value)),
      ],
    ),
  );
  return observation.stats === undefined
    ? { state: 'unreported' as const, byPriority }
    : {
        state: 'reported' as const,
        statistics: inspectQueueStatistics(
          wireRecordSchema.parse(observation.stats),
        ),
        byPriority,
      };
}

function inspectRateSetting(value: WireValue | undefined) {
  const raw = record(value);
  const metadata =
    raw.metadata === undefined
      ? undefined
      : wireRecordSchema.parse(raw.metadata);
  return raw.rateLimit === undefined
    ? { mode: 'default', metadata }
    : {
        mode: 'limited',
        requestsPerSecond: record(raw.rateLimit).requestsPerSecond ?? 0,
        metadata,
      };
}

function inspectRoutingTarget(
  version: WireValue | undefined,
  legacy: WireValue | undefined,
) {
  if (version !== undefined)
    return { type: 'version', ...deploymentVersion(version) };
  return legacy && legacy !== '__unversioned__'
    ? { type: 'legacy-version', version: legacy }
    : { type: 'unversioned' };
}

function inspectRouting(value: WireValue | undefined) {
  const raw = record(value);
  const percent = percentage.parse(raw.rampingVersionPercentage ?? 0);
  return routingConfigurationSchema.parse({
    current: inspectRoutingTarget(
      raw.currentDeploymentVersion,
      raw.currentVersion,
    ),
    ramp:
      percent > 0
        ? {
            type: 'active',
            target: inspectRoutingTarget(
              raw.rampingDeploymentVersion,
              raw.rampingVersion,
            ),
            percentage: percent,
          }
        : { type: 'inactive' },
    ...(raw.updateTime === undefined
      ? {}
      : { updatedAt: time(raw.updateTime) }),
  });
}

export const deploymentDescriptionSchema = z.strictObject({
  conflictToken: base64Schema.min(1),
  workerDeploymentInfo: wireRecordSchema,
  routing: routingConfigurationSchema,
  observation: wireRecordSchema,
});

export function inspectDeploymentDescription(observation: WireRecord) {
  return deploymentDescriptionSchema.parse({
    conflictToken: observation.conflictToken,
    workerDeploymentInfo: observation.workerDeploymentInfo,
    routing: inspectRouting(
      record(observation.workerDeploymentInfo).routingConfig,
    ),
    observation,
  });
}

/** Project one requested section from a normalized DescribeTaskQueue protobuf response. */
export function inspectTaskQueueSection<
  Section extends z.infer<typeof queueSectionSchema>,
>(section: Section, observation: WireRecord): TaskQueueSection<Section> {
  let value: unknown;
  switch (section) {
    case 'pollers':
      value = {
        section,
        pollers: z
          .array(wireRecordSchema)
          .parse(observation.pollers ?? [])
          .map((entry) => ({
            identity: entry.identity ?? '',
            ratePerSecond: entry.ratePerSecond ?? 0,
            lastAccessTime: time(entry.lastAccessTime),
            observation: entry,
          })),
      };
      break;
    case 'statistics':
      value = { section, ...inspectQueueStatisticsReport(observation) };
      break;
    case 'configuration': {
      const raw = record(observation.config);
      const limit = record(observation.effectiveRateLimit);
      const sourceCode = z
        .number()
        .int()
        .parse(limit.rateLimitSource ?? 0);
      value = {
        section,
        ...(observation.effectiveRateLimit === undefined
          ? {}
          : {
              effectiveRateLimit: {
                requestsPerSecond: limit.requestsPerSecond ?? 0,
                source:
                  ['unknown', 'api', 'worker', 'system'][sourceCode] ??
                  'unknown',
                sourceCode,
              },
            }),
        ...(observation.config === undefined
          ? { state: 'unreported' }
          : {
              state: 'reported',
              configuration: {
                queueRateLimit: inspectRateSetting(raw.queueRateLimit),
                fairnessKeysRateLimitDefault: inspectRateSetting(
                  raw.fairnessKeysRateLimitDefault,
                ),
                fairnessWeightOverrides: record(raw.fairnessWeightOverrides),
              },
            }),
      };
      break;
    }
    case 'routing':
      value = { section, ...inspectRouting(observation.versioningInfo) };
      break;
  }
  const result = taskQueueSectionSchema.parse(value);
  if (!isTaskQueueSection(result, section))
    throw new Error(
      `Expected task queue section ${section}, received ${result.section}`,
    );
  return result;
}

const partition = z.strictObject({
  key: z.string().min(1),
  ownerHostName: z.string(),
});
export const taskQueuePartitionsSchema = z.strictObject({
  activityTaskQueuePartitions: z.array(partition),
  workflowTaskQueuePartitions: z.array(partition),
});

export function inspectTaskQueuePartitions(observation: WireRecord) {
  return taskQueuePartitionsSchema.parse({
    activityTaskQueuePartitions: observation.activityTaskQueuePartitions ?? [],
    workflowTaskQueuePartitions: observation.workflowTaskQueuePartitions ?? [],
  });
}

const statisticsReport = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('unreported'),
    byPriority: z.record(z.string(), statistics),
  }),
  z.strictObject({
    state: z.literal('reported'),
    statistics,
    byPriority: z.record(z.string(), statistics),
  }),
]);
export const deploymentVersionDescriptionSchema = z.strictObject({
  workerDeploymentVersionInfo: wireRecordSchema,
  taskQueues: z.array(
    z.strictObject({
      name: z.string().min(1),
      taskType: z.number().int(),
      report: z.union([
        z.strictObject({ state: z.literal('not-requested') }),
        statisticsReport,
      ]),
    }),
  ),
  observation: wireRecordSchema,
});

export function inspectDeploymentVersionDescription(
  observation: WireRecord,
  requested: boolean,
) {
  return deploymentVersionDescriptionSchema.parse({
    workerDeploymentVersionInfo: observation.workerDeploymentVersionInfo,
    taskQueues: z
      .array(wireRecordSchema)
      .parse(observation.versionTaskQueues ?? [])
      .map((queue) => ({
        name: queue.name,
        taskType: queue.type ?? 0,
        report: requested
          ? inspectQueueStatisticsReport(queue)
          : { state: 'not-requested' },
      })),
    observation,
  });
}

import { z } from 'zod';
import { defineOperation } from './operation.js';
import {
  workerOperations,
  deploymentOperations,
} from './operations/workers.js';
import { errorCodeSchema } from './protocol.js';
import { taskQueueReferenceSchema, taskTypeSchema } from './references.js';
import { decimalSchema, preciseTimeSchema } from './wire.js';
import { workerDescriptionSchema } from './worker-information.js';

const timestamp = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const rate = z.number().nonnegative();
const ratio = z.number().min(0).max(1);
const queueName = taskQueueReferenceSchema.omit({ taskType: true });
const target = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('unversioned') }),
  z.strictObject({ type: z.literal('legacy-version'), version: z.string() }),
  z.strictObject({
    type: z.literal('version'),
    deployment: z.string(),
    buildId: z.string(),
  }),
]);

const unavailable = z.strictObject({
  state: z.literal('unavailable'),
  code: errorCodeSchema,
});
const unreported = z.strictObject({ state: z.literal('unreported') });
function observation<Schema extends z.ZodType>(data: Schema) {
  return z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('reported'), data }),
    unreported,
    unavailable,
  ]);
}
const metrics = z.strictObject({
  source: z.string().min(1).max(100),
  observedAt: timestamp,
  scheduleToStartP95Ms: rate.optional(),
  availableSlots: count.optional(),
  usedSlots: count.optional(),
  cpuUtilization: ratio.optional(),
  memoryUtilization: ratio.optional(),
  activityExecutionP95Ms: rate.optional(),
  downstreamLatencyP95Ms: rate.optional(),
  limits: z
    .strictObject({
      cpuUtilization: ratio.positive().optional(),
      memoryUtilization: ratio.positive().optional(),
      downstreamLatencyP95Ms: rate.positive().optional(),
    })
    .optional(),
});

/** A bounded query for host-provided telemetry for one exact Task Queue and Task type. */
export const taskQueueTelemetryOperation = defineOperation({
  id: 'task-queue.telemetry',
  family: 'task-queue',
  behavior: 'read',
  input: z
    .strictObject({
      queue: taskQueueReferenceSchema,
      from: timestamp,
      to: timestamp,
    })
    .refine(({ from, to }) => to >= from && to - from <= 60_000),
  output: observation(metrics),
  reference: ({ queue }) => queue,
});

const section = z.enum([
  'statistics',
  'pollers',
  'configuration',
  'routing',
  'versions',
  'telemetry',
  'workers',
]);
const sample = z.strictObject({
  observedAt: timestamp,
  statistics: observation(
    z.strictObject({
      approximateBacklogCount: decimalSchema,
      approximateBacklogAge: preciseTimeSchema.optional(),
      tasksAddRate: rate,
      tasksDispatchRate: rate,
      rateLimitingActive: z.boolean(),
    }),
  ),
  pollers: observation(z.strictObject({ count, versionKnownCount: count })),
  configuration: observation(
    z.strictObject({
      configuredRequestsPerSecond: rate.optional(),
      effectiveRequestsPerSecond: rate.optional(),
      source: z.enum(['api', 'worker', 'system', 'unknown']).optional(),
    }),
  ),
  routing: observation(
    z.strictObject({
      current: target,
      ramp: z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('inactive') }),
        z.strictObject({ type: z.literal('active'), target, percentage: rate }),
      ]),
    }),
  ),
  versions: observation(
    z.array(z.strictObject({ target, count, unknownPollers: count })).max(2),
  ),
});

const finding = z.strictObject({
  code: z.enum([
    'no-recent-pollers',
    'backlog-growing',
    'backlog-aging',
    'rate-limit-configured',
    'rate-limit-active',
    'routed-build-no-pollers',
    'insufficient-evidence',
    'slots-exhausted',
    'resource-limit-reached',
    'downstream-latency-limit-exceeded',
  ]),
  summary: z.string(),
  evidence: z.array(z.strictObject({ sample: count, section })).min(1),
  nextCheck: z.string().optional(),
});
const followUp = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('task-queue.section'),
    input: workerOperations.queueSection.input,
  }),
  z.strictObject({
    operation: z.literal('worker.describe'),
    input: workerOperations.describe.input,
  }),
  z.strictObject({
    operation: z.literal('deployment.describe-version'),
    input: deploymentOperations.describeVersion.input,
  }),
]);

/** Diagnose a Task Queue with the caller's authorized Temporal observations and optional telemetry. */
export const taskQueueDiagnosisOperation = defineOperation({
  id: 'task-queue.diagnose',
  family: 'task-queue',
  behavior: 'read',
  input: z.strictObject({
    queue: queueName,
    taskType: taskTypeSchema.optional(),
    sampleIntervalMs: z
      .union([z.literal(0), z.number().int().min(100).max(10_000)])
      .default(0),
  }),
  output: z.strictObject({
    queue: queueName,
    observedAt: timestamp,
    rows: z
      .array(
        z.strictObject({
          queue: taskQueueReferenceSchema,
          samples: z.array(sample).min(1).max(2),
          findings: z.array(finding),
          telemetry: taskQueueTelemetryOperation.output.optional(),
          workers: observation(
            z.strictObject({
              hasMore: z.boolean(),
              entries: z
                .array(
                  z.strictObject({
                    workerInstanceKey: z.string(),
                    status:
                      workerDescriptionSchema.shape.heartbeat.shape.status,
                    heartbeatTime: preciseTimeSchema.optional(),
                    slotsAvailable: count.optional(),
                    slotsUsed: count.optional(),
                    cpuUtilization: ratio.optional(),
                    memoryUtilization: ratio.optional(),
                    detailUnavailable: errorCodeSchema.optional(),
                  }),
                )
                .max(10),
            }),
          ).optional(),
        }),
      )
      .min(1)
      .max(3),
    followUps: z.array(followUp).max(30),
    summary: z.string(),
  }),
  reference: ({ queue, taskType }) => ({
    ...queue,
    taskType: taskType ?? 'workflow',
  }),
});

/** Input accepted by CLI, Web, Svelte, MCP, and the Node library. */
export type TaskQueueDiagnosisInput = z.input<
  typeof taskQueueDiagnosisOperation.input
>;
/** A report with observed inputs, findings, and typed follow-up calls. */
export type TaskQueueDiagnosis = z.output<
  typeof taskQueueDiagnosisOperation.output
>;

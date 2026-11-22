import { z } from 'zod';
import { workflowStatusFields } from './execution-information.js';
import { defineOperation } from './operation.js';
import { errorCodeSchema } from './protocol.js';
import { workflowExecutionSchema } from './references.js';
import { encodedHistorySchema } from './replay.js';
import { decimalSchema, preciseTimeSchema } from './wire.js';
import { workerSummarySchema } from './worker-information.js';
import { taskQueueDiagnosisOperation } from './task-queue-diagnosis.js';
import { workflowOperations } from './workflow.js';

const unavailable = z.strictObject({
  state: z.literal('unavailable'),
  code: errorCodeSchema,
});
const section = <Data extends z.ZodType>(data: Data) =>
  z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('captured'), data }),
    unavailable,
  ]);
const queueStatistics = z.object({
  approximateBacklogCount: decimalSchema,
  approximateBacklogAge: preciseTimeSchema.optional(),
  tasksAddRate: z.number().nonnegative(),
  tasksDispatchRate: z.number().nonnegative(),
  rateLimitingActive: z.boolean(),
});
const queueReport = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('reported'),
    statistics: queueStatistics,
  }),
  z.strictObject({ state: z.literal('unreported') }),
]);
const pollers = z.array(
  z.object({
    identity: z.string(),
    lastAccessTime: preciseTimeSchema.optional(),
    ratePerSecond: z.number().nonnegative(),
  }),
);
const workerInventory = z.strictObject({
  entries: z.array(
    workerSummarySchema
      .pick({
        workerInstanceKey: true,
        workerIdentity: true,
        taskQueue: true,
        workerGroupingKey: true,
        status: true,
        statusCode: true,
        startTime: true,
      })
      .strip(),
  ),
  hasMore: z.boolean(),
});

const incidentInput = z.strictObject({
  execution: workflowExecutionSchema,
  includeReplayHistory: z.boolean().optional(),
  includeQueueDiagnosis: z.boolean().optional(),
});
const incidentArtifact = z.strictObject({
  version: z.literal(1),
  capturedAt: z.number().int().nonnegative(),
  execution: workflowExecutionSchema,
  workflow: z.object({
    ...workflowStatusFields,
    workflowType: z.string().optional(),
    startTime: preciseTimeSchema.optional(),
    closeTime: preciseTimeSchema.optional(),
  }),
  history: section(workflowOperations.exportDiagnosticHistory.output),
  taskQueue: section(
    z.strictObject({
      name: z.string(),
      workflow: section(queueReport),
      activity: section(queueReport),
    }),
  ),
  workers: section(
    z.strictObject({
      workflowPollers: section(pollers),
      activityPollers: section(pollers),
      inventory: section(workerInventory),
    }),
  ),
  replayHistory: section(encodedHistorySchema).optional(),
  queueDiagnosis: section(taskQueueDiagnosisOperation.output).optional(),
});

/** Capture a redacted incident artifact for one exact Workflow execution. */
export const incidentCaptureOperation = defineOperation({
  id: 'incident.capture',
  family: 'incident',
  behavior: 'read',
  input: incidentInput,
  output: incidentArtifact,
  reference: ({ execution }) => execution,
});

/** A point-in-time collection of Workflow, History, Task Queue, and Worker observations. */
export type IncidentArtifact = z.output<typeof incidentArtifact>;

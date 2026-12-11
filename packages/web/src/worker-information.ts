import { z } from 'zod';
import { inspectTime, namedCode } from './execution-information.js';
import {
  preciseTimeSchema,
  wireRecordSchema,
  type WireRecord,
} from './wire.js';

const workerStatus = namedCode([
  'unspecified',
  'running',
  'shutting-down',
  'shutdown',
]);
const text = z.string().optional();
export const workerSummarySchema = z.strictObject({
  workerInstanceKey: z.string().min(1),
  workerIdentity: z.string(),
  taskQueue: z.string(),
  workerGroupingKey: text,
  status: workerStatus.schema,
  statusCode: z.number().int(),
  startTime: preciseTimeSchema.optional(),
  observation: wireRecordSchema,
});
const heartbeat = workerSummarySchema.extend({
  heartbeatTime: preciseTimeSchema.optional(),
  elapsedSinceLastHeartbeat: preciseTimeSchema.optional(),
  activityTaskSlotsInfo: wireRecordSchema.optional(),
});
export const workerDescriptionSchema = z.strictObject({
  heartbeat,
  observation: wireRecordSchema,
});
export function inspectWorkerSummary(observation: WireRecord) {
  const status = workerStatus.inspect(observation.status);
  return workerSummarySchema.parse({
    workerInstanceKey: observation.workerInstanceKey,
    workerIdentity: observation.workerIdentity ?? '',
    taskQueue: observation.taskQueue ?? '',
    workerGroupingKey: observation.workerGroupingKey || undefined,
    status: status.name,
    statusCode: status.code,
    startTime: inspectTime(observation.startTime),
    observation,
  });
}
export function inspectWorkerDescription(observation: WireRecord) {
  const raw = wireRecordSchema.parse(
    wireRecordSchema.parse(observation.workerInfo).workerHeartbeat,
  );
  return workerDescriptionSchema.parse({
    heartbeat: {
      ...inspectWorkerSummary(raw),
      heartbeatTime: inspectTime(raw.heartbeatTime),
      elapsedSinceLastHeartbeat: inspectTime(raw.elapsedSinceLastHeartbeat),
      activityTaskSlotsInfo: raw.activityTaskSlotsInfo,
    },
    observation,
  });
}

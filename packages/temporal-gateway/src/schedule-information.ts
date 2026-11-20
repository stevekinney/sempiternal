import { z } from 'zod';
import {
  inspectTime,
  inspectWorkflowStatus,
  namedCode,
  workflowStatusFields,
} from './execution-information.js';
import { runIdSchema } from './references.js';
import {
  base64Schema,
  decimalSchema,
  preciseTimeSchema,
  wireRecordSchema,
  type WireRecord,
} from './wire.js';

const overlap = namedCode([
  'unspecified',
  'skip',
  'buffer-one',
  'buffer-all',
  'cancel-other',
  'terminate-other',
  'allow-all',
]);
const run = z.strictObject({
  workflowId: z.string().min(1),
  runId: runIdSchema,
});
const occurrence = z.strictObject({
  scheduleTime: preciseTimeSchema,
  actualTime: preciseTimeSchema.optional(),
});
const action = z.discriminatedUnion('type', [
  occurrence.extend({
    type: z.literal('workflow'),
    execution: run,
    ...workflowStatusFields,
  }),
  occurrence.extend({ type: z.literal('unreported') }),
]);
const allowance = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('unlimited') }),
  z.strictObject({ type: z.literal('limited'), remaining: decimalSchema }),
]);
export const scheduleDescriptionSchema = z.strictObject({
  conflictToken: base64Schema.min(1),
  schedule: z.strictObject({
    spec: z.strictObject({ timezoneName: z.string() }),
    policies: z.strictObject({
      overlapPolicy: overlap.schema,
      overlapPolicyCode: z.number().int(),
      catchupWindow: preciseTimeSchema.optional(),
      pauseOnFailure: z.boolean(),
    }),
    state: z.strictObject({
      paused: z.boolean(),
      notes: z.string(),
      allowance,
    }),
  }),
  info: z.strictObject({
    actionCount: decimalSchema,
    overlapSkipped: decimalSchema,
    missedCatchupWindow: decimalSchema,
    bufferDropped: decimalSchema,
    bufferSize: decimalSchema,
    recentActions: z.array(action),
    runningWorkflows: z.array(run),
    futureActionTimes: z.array(preciseTimeSchema),
  }),
  observation: wireRecordSchema,
});

export function inspectScheduleDescription(observation: WireRecord) {
  const schedule = wireRecordSchema.parse(observation.schedule);
  const spec = wireRecordSchema.parse(schedule.spec ?? {});
  const policies = wireRecordSchema.parse(schedule.policies ?? {});
  const state = wireRecordSchema.parse(schedule.state ?? {});
  const information = wireRecordSchema.parse(observation.info);
  const policy = overlap.inspect(policies.overlapPolicy);
  const recentActions = z
    .array(wireRecordSchema)
    .parse(information.recentActions ?? [])
    .map((entry) => ({
      scheduleTime: inspectTime(entry.scheduleTime),
      actualTime: inspectTime(entry.actualTime),
      ...(entry.startWorkflowResult === undefined
        ? { type: 'unreported' }
        : {
            type: 'workflow',
            execution: entry.startWorkflowResult,
            ...inspectWorkflowStatus(
              z.number().int().nullish().parse(entry.startWorkflowStatus),
            ),
          }),
    }));
  return scheduleDescriptionSchema.parse({
    conflictToken: observation.conflictToken,
    schedule: {
      spec: { timezoneName: spec.timezoneName ?? 'UTC' },
      policies: {
        overlapPolicy: policy.name,
        overlapPolicyCode: policy.code,
        catchupWindow: inspectTime(policies.catchupWindow),
        pauseOnFailure: policies.pauseOnFailure ?? false,
      },
      state: {
        paused: state.paused ?? false,
        notes: state.notes ?? '',
        allowance: state.limitedActions
          ? { type: 'limited', remaining: state.remainingActions ?? '0' }
          : { type: 'unlimited' },
      },
    },
    info: {
      actionCount: information.actionCount ?? '0',
      overlapSkipped: information.overlapSkipped ?? '0',
      missedCatchupWindow: information.missedCatchupWindow ?? '0',
      bufferDropped: information.bufferDropped ?? '0',
      bufferSize: information.bufferSize ?? '0',
      recentActions,
      runningWorkflows: information.runningWorkflows ?? [],
      futureActionTimes: z
        .array(wireRecordSchema)
        .parse(information.futureActionTimes ?? [])
        .map(inspectTime),
    },
    observation,
  });
}

export const scheduleSummarySchema = z.strictObject({
  scheduleId: z.string().min(1),
  paused: z.boolean(),
  notes: z.string(),
  observation: wireRecordSchema,
});

export function inspectScheduleSummary(observation: WireRecord) {
  const info = wireRecordSchema.parse(observation.info ?? {});
  return scheduleSummarySchema.parse({
    scheduleId: observation.scheduleId,
    paused: info.paused ?? false,
    notes: info.notes ?? '',
    observation,
  });
}

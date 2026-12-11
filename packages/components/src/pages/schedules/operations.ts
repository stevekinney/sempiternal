// The gateway operations this page uses, and nothing else. Creating and updating a schedule are
// not here, because the design draws no form for either.
import {
  scheduleOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const listSchedules = scheduleOperations.list;
export const describeSchedule = scheduleOperations.describe;
export const matchingTimes = scheduleOperations.matchingTimes;
export const patchSchedule = scheduleOperations.patch;
export const deleteSchedule = scheduleOperations.delete;

export type ScheduleSummary = OperationOutput<
  typeof listSchedules
>['entries'][number];
export type ScheduleDescription = OperationOutput<typeof describeSchedule>;
export type PatchInput = OperationInput<typeof patchSchedule>;

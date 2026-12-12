// The gateway operations this page uses, and nothing else. Pausing, resuming and changing the
// options of a standalone activity are not here because the design draws no control that supplies
// what they need.
import { activityOperations } from 'sempiternal-web';
import type { z } from 'zod';

export const describeActivity = activityOperations.describe;
export const activityResult = activityOperations.result;
export const cancelActivity = activityOperations.requestCancellation;
export const terminateActivity = activityOperations.terminate;
export const resetActivity = activityOperations.reset;
export const deleteActivity = activityOperations.delete;

export type ActivityDescription = z.output<typeof describeActivity.output>;
export type ActivityResult = z.output<typeof activityResult.output>;
export type ActivityInfo = ActivityDescription['info'];

/** The four actions the page reviews. Each goes through a plan or the host's direct path. */
export const actionOperations = {
  cancel: cancelActivity,
  terminate: terminateActivity,
  reset: resetActivity,
  delete: deleteActivity,
} as const;
export type ActivityAction = keyof typeof actionOperations;

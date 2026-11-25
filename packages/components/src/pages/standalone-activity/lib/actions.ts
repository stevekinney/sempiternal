import type { OperationPlan } from 'temporal-web';
import type { ActivityAction } from '../operations.js';

export type ActionTarget = {
  namespace: string;
  activityId: string;
  runId: string;
};

/** Cancel and terminate need a reason, and no control on this page draws one, so every request says where it came from. */
export const requestReason = 'Requested from the Temporal UI';

type Request = OperationPlan['request'];

/** The exact `plan.prepare` request, and the input of the direct call, for one action. */
export function actionRequest(
  action: ActivityAction,
  target: ActionTarget,
  requestId: string,
): Extract<
  Request,
  {
    operation:
      | 'standalone-activity.cancel'
      | 'standalone-activity.terminate'
      | 'standalone-activity.reset'
      | 'standalone-activity.delete';
  }
> {
  switch (action) {
    case 'cancel':
      return {
        operation: 'standalone-activity.cancel',
        input: { ...target, requestId, reason: requestReason },
      };
    case 'terminate':
      return {
        operation: 'standalone-activity.terminate',
        input: { ...target, requestId, reason: requestReason },
      };
    case 'reset':
      return {
        operation: 'standalone-activity.reset',
        input: { ...target, requestId },
      };
    case 'delete':
      return { operation: 'standalone-activity.delete', input: target };
  }
}

export type ActionCopy = {
  title: string;
  action: string;
  operation: string;
  effects: string[];
  observed: { label: string; detail: string };
};

/** What the review says each action does, and what Temporal will show once it has acted. */
export function actionCopy(
  action: ActivityAction,
  activityId: string,
): ActionCopy {
  switch (action) {
    case 'cancel':
      return {
        title: `Cancel standalone activity ${activityId}`,
        action: 'Cancel activity',
        operation: 'standalone-activity.cancel',
        effects: [
          'Requests cancellation. A running attempt learns of it at its next heartbeat, so it can still finish before it stops.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the activity as Canceled',
        },
      };
    case 'terminate':
      return {
        title: `Terminate standalone activity ${activityId}`,
        action: 'Terminate activity',
        operation: 'standalone-activity.terminate',
        effects: [
          'Closes the activity at once. No further attempt runs, and a running attempt is not told.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the activity as Terminated',
        },
      };
    case 'reset':
      return {
        title: `Reset standalone activity ${activityId}`,
        action: 'Reset activity',
        operation: 'standalone-activity.reset',
        effects: [
          'Sets the attempt count back to the first attempt and schedules a new attempt. Its heartbeat details and options are kept.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the activity on its first attempt again',
        },
      };
    case 'delete':
      return {
        title: `Delete standalone activity ${activityId}`,
        action: 'Delete activity',
        operation: 'standalone-activity.delete',
        effects: [
          'Removes the closed activity and its record. It cannot be read afterward.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: `Temporal no longer finds ${activityId}`,
        },
      };
  }
}

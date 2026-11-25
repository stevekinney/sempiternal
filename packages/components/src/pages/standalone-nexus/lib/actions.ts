import type { OperationPlan } from 'temporal-web';
import type { OperationAction } from '../operations.js';

export type ActionTarget = {
  namespace: string;
  operationId: string;
  runId: string;
};

/** Cancel and terminate need a reason, and no control on this page draws one, so every request says where it came from. */
export const requestReason = 'Requested from the Temporal UI';

type Request = OperationPlan['request'];

/** The exact `plan.prepare` request, and the input of the direct call, for one action. */
export function actionRequest(
  action: OperationAction,
  target: ActionTarget,
  requestId: string,
): Extract<
  Request,
  {
    operation:
      | 'standalone-nexus.cancel'
      | 'standalone-nexus.terminate'
      | 'standalone-nexus.delete';
  }
> {
  switch (action) {
    case 'cancel':
      return {
        operation: 'standalone-nexus.cancel',
        input: { ...target, requestId, reason: requestReason },
      };
    case 'terminate':
      return {
        operation: 'standalone-nexus.terminate',
        input: { ...target, requestId, reason: requestReason },
      };
    case 'delete':
      return { operation: 'standalone-nexus.delete', input: target };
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
  action: OperationAction,
  operationId: string,
): ActionCopy {
  switch (action) {
    case 'cancel':
      return {
        title: `Cancel standalone Nexus operation ${operationId}`,
        action: 'Cancel operation',
        operation: 'standalone-nexus.cancel',
        effects: [
          'Requests cancellation from the handler. The handler decides whether to stop, so the operation can still finish.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the operation as Canceled',
        },
      };
    case 'terminate':
      return {
        title: `Terminate standalone Nexus operation ${operationId}`,
        action: 'Terminate operation',
        operation: 'standalone-nexus.terminate',
        effects: [
          'Closes the operation at once. The handler is not asked to stop and keeps running what it started.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal shows the operation as Terminated',
        },
      };
    case 'delete':
      return {
        title: `Delete standalone Nexus operation ${operationId}`,
        action: 'Delete operation',
        operation: 'standalone-nexus.delete',
        effects: [
          'Removes the closed operation and its record. It cannot be read afterward.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: `Temporal no longer finds ${operationId}`,
        },
      };
  }
}

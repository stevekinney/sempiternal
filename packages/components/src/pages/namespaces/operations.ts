import type { OperationPlan } from 'temporal-web';
import {
  operationPlanDriver,
  type PlanDriver,
} from '../../resources/plan-driver.js';

/** The review's words for deleting one namespace, from the prototype's `namespace.delete` plan. */
export function deletePlanCopy(name: string) {
  return {
    title: `Delete namespace ${name}`,
    action: 'Delete namespace',
    operation: 'namespace.delete',
    effects: [
      `Removes ${name} and, after the deletion runs, every workflow, schedule and history in it.`,
      'Deleting a namespace cannot be undone.',
    ],
    observed: {
      label: 'Seen in Temporal',
      detail: `Temporal shows ${name} as Deleting`,
    },
  };
}

/**
 * `plan.prepare`, `plan.show` and `plan.apply` for `namespace.delete` on one namespace. `onApplied`
 * runs after Temporal accepted the apply, so the listing can read again and show the new state.
 */
export function deletePlanDriver(
  name: string,
  onApplied: () => void,
): PlanDriver<OperationPlan> {
  const driver = operationPlanDriver({
    request: { operation: 'namespace.delete', input: { namespace: name } },
  });
  return {
    ...driver,
    async apply(transport, plan, confirm) {
      const outcome = await driver.apply(transport, plan, confirm);
      onApplied();
      return outcome;
    },
  };
}

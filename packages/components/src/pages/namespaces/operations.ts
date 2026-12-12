import type { OperationPlan } from 'sempiternal-web';
import {
  describeOperationPlan,
  withTargetFacts,
  type PlanFacts,
} from '../../lib/plan-facts.js';
import {
  operationPlanDriver,
  type PlanDriver,
} from '../../resources/plan-driver.js';

/** The review's words for deleting one namespace, from the prototype's `namespace.delete` plan. */
export function deletePlanCopy(name: string) {
  return {
    title: 'Delete namespace',
    resource: name,
    action: 'Delete namespace',
    operation: 'namespace.delete',
    effects: [
      `Removes ${name} and, after the deletion runs, every workflow, schedule and history in it.`,
      'This cannot be undone.',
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

/** Temporal's namespace state codes, as the plan records them in its precondition. */
const stateWords: Record<number, string> = {
  1: 'Registered',
  2: 'Deprecated',
  3: 'Deleting',
};

/**
 * What the review shows for a delete: the state the plan was prepared against, then its lifetime and
 * digest. The title already names the namespace, so no row repeats it, and "cannot be undone" is one
 * of the review's effects. A delete plan carries only the host's generic line that the state can
 * change after the check, which the apply checklist already says, so the review leaves it out.
 */
export function describeDeletePlan(plan: OperationPlan): PlanFacts {
  const facts = describeOperationPlan(plan);
  const stateCode = plan.preconditions.find(
    (precondition) => precondition.stateCode !== undefined,
  )?.stateCode;
  const state = stateCode === undefined ? undefined : stateWords[stateCode];
  return withTargetFacts(
    { ...facts, limitations: undefined },
    state === undefined ? [] : [{ term: 'State', definition: state }],
  );
}

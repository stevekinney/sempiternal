import type { OperationPlan } from 'temporal-web';
import { describeOperationPlan, type PlanFacts } from '../../lib/plan-facts.js';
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
 * What the review shows for a delete: the selection, then the target and the state the plan was prepared against, then
 * the plan's own limits followed by the one this operation adds, which no plan carries.
 */
export function describeDeletePlan(plan: OperationPlan): PlanFacts {
  const facts = describeOperationPlan(plan);
  const input = plan.request.input as { namespace: string };
  const stateCode = plan.preconditions.find(
    (precondition) => precondition.stateCode !== undefined,
  )?.stateCode;
  const state = stateCode === undefined ? undefined : stateWords[stateCode];
  const prepared = facts.items.findIndex((item) => item.term === 'Prepared');
  return {
    ...facts,
    items: [
      ...facts.items.slice(0, prepared),
      {
        term: 'Resource',
        definition: { type: 'code', value: `namespace ${input.namespace}` },
      },
      ...(state === undefined ? [] : [{ term: 'State', definition: state }]),
      ...facts.items.slice(prepared),
    ],
    limitations: [
      ...(facts.limitations ?? []),
      'Deleting a namespace cannot be undone.',
    ],
  };
}

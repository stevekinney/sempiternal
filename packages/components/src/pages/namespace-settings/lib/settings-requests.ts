// The exact `plan.prepare` request of each removal the settings page reviews.
import type { OperationPlan } from 'sempiternal-web';

export const removeAttributeRequest = (
  namespace: string,
  name: string,
): OperationPlan['request'] => ({
  operation: 'namespace.remove-search-attributes',
  input: { namespace, attributes: [name] },
});

export const deleteRuleRequest = (
  namespace: string,
  ruleId: string,
): OperationPlan['request'] => ({
  operation: 'workflow-rule.delete',
  input: { namespace, ruleId },
});

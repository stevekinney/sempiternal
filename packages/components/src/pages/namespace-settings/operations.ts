// The gateway operations the namespace settings page uses, and nothing else. A namespace is read
// with `namespace.describe` and `namespace.search-attributes`, its workflow rules with
// `workflow-rule.list` and `workflow-rule.describe`. The changes are `namespace.update` (the
// retention and the archival switch, sent directly) and two reviewed removals. Adding a search attribute, creating a
// rule and triggering a rule by hand are not here, because the design draws no control for them.
import {
  namespaceOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const describeNamespace = namespaceOperations.describe;
export const readSearchAttributes = namespaceOperations.searchAttributeSchema;
export const listRules = namespaceOperations.listRules;
export const describeRule = namespaceOperations.rule;
export const updateNamespace = namespaceOperations.update;
/** Named for the capability read and the plan request, which carry the operation's id. */
export const removeSearchAttributes =
  namespaceOperations.removeSearchAttributes;
export const deleteRule = namespaceOperations.deleteRule;

export type NamespaceDescription = OperationOutput<typeof describeNamespace>;
export type WorkflowRule = OperationOutput<typeof describeRule>['rule'];
export type UpdateNamespaceInput = OperationInput<typeof updateNamespace>;

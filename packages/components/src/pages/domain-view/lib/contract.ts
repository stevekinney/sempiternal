// What a workflow type must register for the toolkit to draw a domain view of it: the durable
// approval protocol (`documentation/native-approval-contract.md#approval-protocol`). A Workflow that
// opens a request with `openApproval` declares the `sempiternal.approval.state` Query and the
// `sempiternal.approval.decide` Update, and `approvalWorkflowMessages` puts both in its application
// manifest. `application.describe` carries each message's name and kind, so the contract is read
// by those reserved names. The protocol version cannot tell this contract from an older one that
// also says `1`, so it is not consulted. The page never sends the messages itself: it reads and
// decides through `approval.inspect` and `approval.decide`, which the host installs.
import { approvalMessageNames } from 'sempiternal-web';
import type { DeclaredWorkflow } from '../operations.js';

export const contractNames = approvalMessageNames;

export type Outcome = 'Approved' | 'Rejected';
export type DomainContract = {
  /** The Query that reports one approval request's state. */
  query: string;
  /** The Update `approval.decide` sends on the reviewer's behalf. */
  decide: string;
};

/** The registered contract of one workflow type in one namespace, or `undefined` when it has none. */
export function contractOf(
  workflows: readonly DeclaredWorkflow[],
  namespace: string,
  workflowType: string,
): DomainContract | undefined {
  const declared = workflows.find(
    (workflow) =>
      workflow.workflowType === workflowType &&
      workflow.namespace === namespace,
  );
  if (declared === undefined) return undefined;
  const declares = (kind: 'query' | 'update', name: string) =>
    declared.messages.some(
      (message) => message.kind === kind && message.name === name,
    );
  return declares('query', contractNames.state) &&
    declares('update', contractNames.decide)
    ? { query: contractNames.state, decide: contractNames.decide }
    : undefined;
}

/** The codes the host answers when it has no manifest or does not install the operation. */
export const noManifestCodes: readonly string[] = [
  'INVALID_INPUT',
  'UNSUPPORTED',
  'NOT_FOUND',
];

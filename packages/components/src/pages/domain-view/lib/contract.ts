// What a workflow type must register for the toolkit to draw a domain view of it. Nothing in
// `application.describe` marks which message decides, so the contract is read by name: a query
// that describes the decision a run holds, and a signal or an update for each of the two outcomes.
// A workflow type that declares fewer than these has no domain view.
import type { DeclaredWorkflow } from '../operations.js';

export const contractNames = {
  query: 'decision',
  approve: 'approve',
  reject: 'reject',
} as const;

export type Outcome = 'Approved' | 'Rejected';
export type DecisionHandler = { name: string; kind: 'signal' | 'update' };
export type DomainContract = {
  query: string;
  approve: DecisionHandler;
  reject: DecisionHandler;
};

const decisionHandler = (
  workflow: DeclaredWorkflow,
  name: string,
): DecisionHandler | undefined => {
  const message = workflow.messages.find(
    (candidate) => candidate.name === name,
  );
  return message !== undefined &&
    (message.kind === 'signal' || message.kind === 'update')
    ? { name, kind: message.kind }
    : undefined;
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
  const query = declared.messages.some(
    (message) =>
      message.kind === 'query' && message.name === contractNames.query,
  );
  const approve = decisionHandler(declared, contractNames.approve);
  const reject = decisionHandler(declared, contractNames.reject);
  return query && approve !== undefined && reject !== undefined
    ? { query: contractNames.query, approve, reject }
    : undefined;
}

/** The codes the host answers when it has no manifest or does not install the operation. */
export const noManifestCodes: readonly string[] = [
  'INVALID_INPUT',
  'UNSUPPORTED',
  'NOT_FOUND',
];

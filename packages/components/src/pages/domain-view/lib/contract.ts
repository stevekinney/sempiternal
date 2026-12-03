// What a workflow type must register for the toolkit to draw a domain view of it. The repository's
// decision contract is `approvalWorkflow` (`fixtures/temporal/approval-contract.ts`): a `decision`
// query that answers `{ version, pending, decision? }` and one `decide` update that takes
// `[{ version, decision: 'approved' | 'rejected' }]`. `application.describe` carries each message's
// name, kind and JSON Schema, so the contract is read by those names and checked against those
// schemas: a type that declares the names with other shapes has no domain view. A decision that
// is a pair of signals or updates named `approve` and `reject` is not recognised, because nothing
// in the repository declares one.
import type { DeclaredWorkflow } from '../operations.js';

export const contractNames = {
  query: 'decision',
  decide: 'decide',
} as const;

export type Outcome = 'Approved' | 'Rejected';
export type DomainContract = {
  /** The query that reports the decision a run holds. */
  query: string;
  /** The update that reserves a decision against the version the query last reported. */
  decide: string;
};

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const properties = (schema: unknown): Record<string, unknown> =>
  record(record(schema)?.properties) ?? {};
const isNumeric = (schema: unknown) => {
  const type = record(schema)?.type;
  return type === 'integer' || type === 'number';
};
const allows = (schema: unknown, ...values: string[]) => {
  const options = record(schema)?.enum;
  return (
    Array.isArray(options) && values.every((value) => options.includes(value))
  );
};

/** The query answers a numeric `version` and a boolean `pending`. */
const answersDecision = (outputSchema: unknown) => {
  const declared = properties(outputSchema);
  return (
    isNumeric(declared.version) && record(declared.pending)?.type === 'boolean'
  );
};

/** The update's one argument is an object with a numeric `version` and a `decision` that may be either outcome. */
const takesDecision = (inputSchema: unknown) => {
  const items = record(inputSchema)?.items;
  const first = Array.isArray(items) ? items[0] : undefined;
  const declared = properties(first);
  return (
    isNumeric(declared.version) &&
    allows(declared.decision, 'approved', 'rejected')
  );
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
  const query = declared.messages.find(
    (message) =>
      message.kind === 'query' && message.name === contractNames.query,
  );
  const decide = declared.messages.find(
    (message) =>
      message.kind === 'update' && message.name === contractNames.decide,
  );
  return query?.kind === 'query' &&
    answersDecision(query.outputSchema) &&
    decide?.kind === 'update' &&
    takesDecision(decide.inputSchema)
    ? { query: contractNames.query, decide: contractNames.decide }
    : undefined;
}

/** The codes the host answers when it has no manifest or does not install the operation. */
export const noManifestCodes: readonly string[] = [
  'INVALID_INPUT',
  'UNSUPPORTED',
  'NOT_FOUND',
];

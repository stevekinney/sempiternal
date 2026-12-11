// The exact `plan.prepare` request for starting and stopping a batch, and the words each review
// uses. `batch.start` also needs a rate, and the design draws no field for one, so every start
// asks for the same modest one; `batch.stop` needs a reason, and the stop review draws none, so
// it says where the request came from.

import type { OperationPlan } from 'sempiternal-web';

export const operationsPerSecond = 10;
export const stopReason = 'Stopped from the Temporal UI';

export type Operation = 'terminate' | 'cancel' | 'signal';
export const operations: {
  value: Operation;
  label: string;
  verb: string;
  effect: string;
}[] = [
  {
    value: 'terminate',
    label: 'Terminate',
    verb: 'Terminate',
    effect: 'Terminates each selected run.',
  },
  {
    value: 'cancel',
    label: 'Cancel',
    verb: 'Request cancellation of',
    effect:
      'Requests cancellation of each selected run. Each workflow decides what to do with it.',
  },
  {
    value: 'signal',
    label: 'Signal',
    verb: 'Signal',
    effect: 'Sends the signal to each selected run.',
  },
];

type Request = OperationPlan['request'];
export type StartRequest = Extract<Request, { operation: 'batch.start' }>;
export type StopRequest = Extract<Request, { operation: 'batch.stop' }>;

export const startRequest = (input: {
  namespace: string;
  jobId: string;
  reason: string;
  query: string;
  action: Operation;
  /** The signal's name, which a signal batch needs and no other operation carries. */
  signalName?: string;
}): StartRequest => ({
  operation: 'batch.start',
  input: {
    namespace: input.namespace,
    jobId: input.jobId,
    reason: input.reason.trim(),
    target: { type: 'query', query: input.query.trim() },
    action: input.action,
    ...(input.action === 'signal'
      ? { signal: { name: (input.signalName ?? '').trim() } }
      : {}),
    maxOperationsPerSecond: operationsPerSecond,
  },
});

export const stopRequest = (input: {
  namespace: string;
  jobId: string;
}): StopRequest => ({
  operation: 'batch.stop',
  input: { ...input, reason: stopReason },
});

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

/** The job id the form suggests, from the operation and the reason. The person can change it. */
export const suggestedJobId = (action: Operation, reason: string) =>
  [action, slug(reason)].filter((part) => part !== '').join('-');

const quote = (value: string) =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * The query for runs selected in Executions: the selection names workflow ids, and an operation
 * that terminates or cancels acts on open runs, so the query asks for the open runs of those ids.
 */
export const selectionQuery = (ids: readonly string[]) =>
  `WorkflowId IN (${ids.map(quote).join(', ')}) AND ExecutionStatus = 'Running'`;

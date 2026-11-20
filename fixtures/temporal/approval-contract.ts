import { defineWorkflowMessages, referenceKey } from 'temporal-integration';
import type { ApplicationProjection } from 'temporal-integration';
import { z } from 'zod';

const decision = z.enum(['approved', 'rejected']);

export const approvalContract = defineWorkflowMessages({
  workflowType: 'approvalWorkflow',
  protocolVersion: '1',
  messages: {
    status: {
      kind: 'query',
      name: 'decision',
      description: 'Read the current decision version and pending state.',
      input: z.tuple([]),
      output: z.strictObject({
        version: z.number().int().positive(),
        pending: z.boolean(),
        decision: decision.optional(),
      }),
    },
    decide: {
      kind: 'update',
      name: 'decide',
      description:
        'Reserve the expected version and report the applied decision after release.',
      input: z.tuple([
        z.strictObject({ version: z.number().int().positive(), decision }),
      ]),
      output: decision,
    },
    release: {
      kind: 'signal',
      name: 'allowDecision',
      description: 'Release the pending decision for application.',
      input: z.tuple([]),
      output: z.void(),
    },
    withdraw: {
      kind: 'signal',
      name: 'withdrawDecision',
      description: 'Withdraw the pending decision before it is applied.',
      input: z.tuple([]),
      output: z.void(),
    },
  },
});

type ApprovalStatus = z.output<typeof approvalContract.messages.status.output>;

export const projectApproval: ApplicationProjection<
  ApprovalStatus,
  ApprovalStatus & { receivedAt: number }
> = ({ resolved, evidence, observations }) => {
  const query = evidence.find(
    (item) =>
      item.origin === 'application-query' &&
      referenceKey(item.execution) === referenceKey(resolved),
  );
  return query
    ? [
        {
          data: { ...observations, receivedAt: query.receivedAt },
          sources: [query.execution],
        },
      ]
    : [];
};

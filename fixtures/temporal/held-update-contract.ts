import { defineWorkflowMessages, referenceKey } from 'sempiternal-web';
import type { ApplicationProjection } from 'sempiternal-web';
import { z } from 'zod';

const choice = z.enum(['first', 'second']);

/**
 * A Workflow whose Update is held at the accepted stage until a Signal releases or withdraws it.
 * It witnesses the Update lifecycle the gateway carries: update-with-start, the accepted stage,
 * polling an Update, Worker replacement while it is held, and a handler that fails after acceptance.
 */
export const heldUpdateContract = defineWorkflowMessages({
  workflowType: 'heldUpdateWorkflow',
  protocolVersion: '1',
  messages: {
    status: {
      kind: 'query',
      name: 'heldState',
      description: 'Read the current version and whether an Update is held.',
      input: z.tuple([]),
      output: z.strictObject({
        version: z.number().int().positive(),
        pending: z.boolean(),
        choice: choice.optional(),
      }),
    },
    hold: {
      kind: 'update',
      name: 'hold',
      description:
        'Hold the expected version and report the applied choice after release.',
      input: z.tuple([
        z.strictObject({ version: z.number().int().positive(), choice }),
      ]),
      output: choice,
    },
    release: {
      kind: 'signal',
      name: 'releaseHold',
      description: 'Release the held Update so its choice is applied.',
      input: z.tuple([]),
      output: z.void(),
    },
    withdraw: {
      kind: 'signal',
      name: 'withdrawHold',
      description: 'Withdraw the held Update before it is applied.',
      input: z.tuple([]),
      output: z.void(),
    },
  },
});

type HeldState = z.output<typeof heldUpdateContract.messages.status.output>;

export const projectHeldUpdate: ApplicationProjection<
  HeldState,
  HeldState & { receivedAt: number }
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

import { z } from 'zod';
import { defineOperation } from './operation.js';
import {
  identifierSchema,
  namespaceSchema,
  runIdSchema,
} from './references.js';

/** The server connection and exact seeded runs owned by a development worktree. */
export const worktreeDevelopmentStateSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('closed') }),
  z.strictObject({
    state: z.literal('running'),
    address: z.string(),
    namespace: namespaceSchema,
    taskQueue: identifierSchema,
    runs: z
      .array(
        z.strictObject({ workflowId: identifierSchema, runId: runIdSchema }),
      )
      .max(100),
  }),
]);
export type WorktreeDevelopmentState = z.output<
  typeof worktreeDevelopmentStateSchema
>;

const operation = (action: 'up' | 'status' | 'down') =>
  defineOperation({
    id: `host.dev.${action}`,
    family: 'host',
    behavior: action === 'status' ? 'read' : 'command',
    input: z.strictObject({ preset: identifierSchema }),
    output: worktreeDevelopmentStateSchema,
    reference: (_, { connectionId }) => ({ kind: 'connection', connectionId }),
  });

/** Manage a development worktree explicitly configured by the host. */
export const worktreeDevelopmentOperations = {
  up: operation('up'),
  status: operation('status'),
  down: operation('down'),
};

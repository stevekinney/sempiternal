import { z } from 'zod';
import type { OperationError } from './protocol.js';
import { identifierSchema } from './references.js';

/**
 * What the server saw on the Workflow's task queue when an operation that needs a worker ran out
 * of time. `recentPollers` counts the workers Temporal reported as polling recently; it is an
 * observation, not a guarantee. A Workflow pinned to a build also needs a worker on that build.
 */
export const workerPresenceSchema = z.strictObject({
  taskQueue: identifierSchema,
  recentPollers: z.number().int().nonnegative(),
  observedAt: z.number().int().nonnegative(),
});
export type WorkerPresence = z.infer<typeof workerPresenceSchema>;

/** Read the worker diagnosis from an operation error, when the server attached one. */
export function workerPresence(
  error: Pick<OperationError, 'details'>,
): WorkerPresence | undefined {
  return workerPresenceSchema.safeParse(error.details?.worker).data;
}

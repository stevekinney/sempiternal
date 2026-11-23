import { createReadResource, type ReadResource } from 'temporal-svelte';
import type { Operation, OperationTransport } from 'temporal-web';
import type { z } from 'zod';
import type { TemporalUiScope } from '../host/types.js';
import { scopeKeyOf } from './scope-key.js';

export type ReadOperationOptions<
  Input extends z.ZodType,
  Output extends z.ZodType,
> = {
  operation: Operation<Input, Output>;
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  readInput: () => z.input<Input>;
  /** Return false to hold the read, for example until a prerequisite is chosen. */
  enabled?: () => boolean;
  keepPrevious?: boolean;
  freshness?: {
    staleAfterMs?: number;
    pollEveryMs?: number;
    focus?: boolean;
    reconnect?: boolean;
  };
};

/**
 * A finite read of one gateway operation, scoped by `[connectionId, authorizationKey, namespace]`.
 * A scope change drops the previous result, an authorization failure wipes it, and a read error
 * with a prior result becomes a refresh error that keeps the result: the behaviors of the
 * `temporal-svelte` read resource, with the scope fixed in one place instead of at every call site.
 */
export function createReadOperation<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(
  options: ReadOperationOptions<Input, Output>,
): ReadResource<z.output<Output>> {
  type Scoped = { scope: string; input: z.input<Input> };
  // The scope travels inside the read input, because the resource restarts only when its input
  // changes: a new connection, authorization key or namespace must read as a new input.
  return createReadResource<Scoped, z.output<Output>>({
    operationId: options.operation.descriptor.id,
    readInput: () => ({
      scope: scopeKeyOf(options.transport(), options.scope()),
      input: options.readInput(),
    }),
    key: ({ scope, input }) =>
      JSON.stringify([scope, options.operation.descriptor.id, input]),
    scopeKey: ({ scope }) => scope,
    read: ({ input }, signal) =>
      options.transport().execute(options.operation, input, { signal }),
    ...(options.enabled === undefined
      ? {}
      : { shouldReadAutomatically: options.enabled }),
    ...(options.keepPrevious === undefined
      ? {}
      : { keepPrevious: options.keepPrevious }),
    ...(options.freshness === undefined
      ? {}
      : { freshness: options.freshness }),
  });
}

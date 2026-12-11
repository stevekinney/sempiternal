import { createReadResource, type ReadResource } from 'temporal-svelte';
import type { Operation, OperationTransport } from 'sempiternal-web';
import type { z } from 'zod';
import type { TemporalUiScope } from '../../../host/types.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';

/**
 * A finite read that waits for a condition. `createReadOperation` evaluates its `enabled` only when
 * the read's input changes, so a condition that flips with the input unchanged (a count that is
 * wanted only once a query is typed, a list that waits for a capability check) would never start
 * the read. Here the gate is part of the read's key: opening the gate is a new read, and closing
 * it drops the result, so nothing stale from a closed gate is ever shown.
 */
export function createGatedRead<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(options: {
  operation: Operation<Input, Output>;
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  readInput: () => z.input<Input>;
  enabled: () => boolean;
  freshness?: {
    staleAfterMs?: number;
    pollEveryMs?: number;
    focus?: boolean;
    reconnect?: boolean;
  };
}): ReadResource<z.output<Output>> {
  type Scoped = { scope: string; input: z.input<Input>; open: boolean };
  const id = options.operation.descriptor.id;
  return createReadResource<Scoped, z.output<Output>>({
    operationId: id,
    readInput: () => {
      const open = options.enabled();
      return {
        scope: scopeKeyOf(options.transport(), options.scope()),
        input: open ? options.readInput() : (undefined as z.input<Input>),
        open,
      };
    },
    key: ({ scope, input, open }) => JSON.stringify([scope, id, open, input]),
    scopeKey: ({ scope }) => scope,
    read: ({ input }, signal) =>
      options.transport().execute(options.operation, input, { signal }),
    shouldReadAutomatically: ({ open }) => open,
    ...(options.freshness === undefined
      ? {}
      : { freshness: options.freshness }),
  });
}

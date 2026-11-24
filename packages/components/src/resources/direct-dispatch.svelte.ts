import type { Operation, OperationTransport } from 'temporal-web';
import type { z } from 'zod';
import type { TemporalUiScope } from '../host/types.js';
import { createCapabilityResource } from './capability-resource.svelte.js';

/**
 * What a plan review offers beside the reviewed path, from what `connection.capabilities` reports
 * for the exact call: `direct` when the host also runs it without a review, `review-plan-required`
 * when the host is plan-only, and nothing while the host has not answered or when the call is held
 * back for another reason (the review's own apply is refused then too, so there is nothing to offer).
 */
export function createDirectDispatch<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  operation: Operation<Input, Output>;
  input: () => z.input<Input>;
}) {
  const capabilities = createCapabilityResource({
    transport: options.transport,
    scope: options.scope,
    calls: () => [
      { operation: options.operation.descriptor.id, input: options.input() },
    ],
  });
  return {
    /** Starts the read; call it from an effect and return the result as its cleanup. */
    activate: () => capabilities.resource.activate(),
    get direct():
      | {
          dispatch: 'direct' | 'review-plan-required';
          run: () => Promise<unknown>;
        }
      | undefined {
      const kind = capabilities.verdict(options.operation.descriptor.id)?.kind;
      const dispatch =
        kind === 'plan-required'
          ? 'review-plan-required'
          : kind === 'available' || kind === 'preview'
            ? 'direct'
            : undefined;
      return dispatch === undefined
        ? undefined
        : {
            dispatch,
            run: () =>
              options.transport().execute(options.operation, options.input()),
          };
    },
  };
}

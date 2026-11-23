import { createCommandTracker } from 'temporal-svelte';
import type {
  Operation,
  OperationTransport,
  RecoveryReceipt,
  ResourceReference,
} from 'temporal-web';
import { TemporalOperationError } from 'temporal-web';
import type { z } from 'zod';
import type { TemporalUiScope } from '../host/types.js';
import {
  reconcileUnknownOutcome,
  type Reconciliation,
} from './reconcile-policy.js';
import { scopeKeyOf } from './scope-key.js';

export type CommandOperationOptions = {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  /** Called with each succeeded command's invalidation list so pages can refresh what it staled. */
  invalidate?: (
    invalidates: readonly string[],
    target: ResourceReference,
  ) => void;
};

/**
 * Runs gateway commands through `createCommandTracker` with `invalidate` wired to each
 * descriptor's `invalidates`, and applies the reconciliation policy: a command that resolves as
 * `UNKNOWN_OUTCOME` is reconciled once and never dispatched again. Callers read
 * `error.detail.outcome` and `retry`; this never offers a retry for an unknown outcome.
 */
export function createCommandOperation(options: CommandOperationOptions) {
  const tracker = createCommandTracker({
    scopeKey: () => scopeKeyOf(options.transport(), options.scope()),
    invalidate: (descriptor, target) =>
      options.invalidate?.(descriptor.invalidates, target),
  });
  let reconciliation = $state.raw<Reconciliation | undefined>();

  return {
    get commands() {
      return tracker.commands;
    },
    forTarget: tracker.forTarget,
    get reconciliation() {
      return reconciliation;
    },
    async run<Input extends z.ZodType, Output extends z.ZodType>(
      operation: Operation<Input, Output>,
      input: z.input<Input>,
      target: ResourceReference,
      receiptFor?: () => RecoveryReceipt | undefined,
    ): Promise<z.output<Output>> {
      reconciliation = undefined;
      try {
        return await tracker.run(operation.descriptor, target, () =>
          options.transport().execute(operation, input),
        );
      } catch (error) {
        if (
          error instanceof TemporalOperationError &&
          error.detail.code === 'UNKNOWN_OUTCOME'
        ) {
          reconciliation = await reconcileUnknownOutcome(
            options.transport(),
            error,
            receiptFor ?? (() => undefined),
          );
        }
        throw error;
      }
    },
    dispose() {
      tracker.dispose();
    },
  };
}

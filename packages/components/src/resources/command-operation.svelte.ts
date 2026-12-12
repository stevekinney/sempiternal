import { createCommandTracker } from 'temporal-svelte';
import type {
  Operation,
  OperationTransport,
  RecoveryReceipt,
  ResourceReference,
} from 'sempiternal-web';
import { TemporalOperationError } from 'sempiternal-web';
import type { z } from 'zod';
import type { TemporalUiScope } from '../host/types.js';
import {
  reconcileUnknownOutcome,
  type Reconciliation,
} from './reconcile-policy.js';
import { scopeKeyOf } from './scope-key.js';
import { tabCommandHistory } from './tab-command-history.svelte.js';

/** "workflow.terminate" becomes "Workflow terminate", the title a command has when none is given. */
function defaultTitle(operationId: string): string {
  const spaced = operationId.replace(/[.-]/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const namespaceOf = (target: ResourceReference, fallback?: string) =>
  'namespace' in target && typeof target.namespace === 'string'
    ? target.namespace
    : fallback;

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
 * descriptor's `invalidates`. Each command is also recorded in this tab's command history, which is
 * what the command journal shows for the commands no host receipt covers. It applies the reconciliation policy: a command that resolves as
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
  let sequence = 0;
  const instance = Date.now().toString(36);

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
      title?: string,
    ): Promise<z.output<Output>> {
      reconciliation = undefined;
      const scope = options.scope();
      const history = {
        id: `${instance}-${++sequence}`,
        at: Date.now(),
        connectionId: scope.connectionId,
        ...(namespaceOf(target, scope.namespace) === undefined
          ? {}
          : { namespace: namespaceOf(target, scope.namespace) }),
        operation: operation.descriptor.id,
        title: title ?? defaultTitle(operation.descriptor.id),
      };
      const receipt = () => {
        const found = receiptFor?.();
        return found === undefined ? {} : { receipt: found };
      };
      tabCommandHistory.record({
        ...history,
        status: 'pending',
        ...receipt(),
      });
      try {
        const result = await tracker.run(operation.descriptor, target, () =>
          options.transport().execute(operation, input),
        );
        tabCommandHistory.record({
          ...history,
          status: 'success',
          ...receipt(),
        });
        return result;
      } catch (error) {
        if (error instanceof TemporalOperationError)
          tabCommandHistory.record({
            ...history,
            status: 'error',
            error: {
              code: error.detail.code,
              outcome: error.detail.outcome ?? 'unknown',
              retry: error.detail.retry ?? 'do-not-retry',
              message: error.detail.message,
            },
            ...receipt(),
          });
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

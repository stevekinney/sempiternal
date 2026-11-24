import { namespaceOperations } from 'temporal-web';
import type { Operation, OperationTransport } from 'temporal-web';
import type { z } from 'zod';
import type { TemporalUiScope } from '../host/types.js';
import { createCapabilityResource } from './capability-resource.svelte.js';
import { createReadOperation } from './read-operation.svelte.js';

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
  // `connection.capabilities` names a namespace, and a connection-level page has none. Which
  // namespace is asked about does not change the verdict for a connection-level operation, so
  // the first namespace the connection lists stands in for it.
  const namespaces = createReadOperation({
    operation: namespaceOperations.list,
    transport: options.transport,
    scope: options.scope,
    readInput: () => ({ pageSize: 1 }),
    enabled: () => options.scope().namespace === undefined,
  });
  const scope = (): TemporalUiScope => {
    const current = options.scope();
    const first = namespaces.result?.data.entries[0]?.namespaceInfo.name;
    return current.namespace === undefined && first !== undefined
      ? { ...current, namespace: first }
      : current;
  };
  const capabilities = createCapabilityResource({
    transport: options.transport,
    scope,
    calls: () => [
      { operation: options.operation.descriptor.id, input: options.input() },
    ],
  });
  return {
    /** Starts the read; call it from an effect and return the result as its cleanup. */
    activate: () => {
      const stopNamespaces = namespaces.activate();
      const stopCapabilities = capabilities.resource.activate();
      return () => {
        stopNamespaces();
        stopCapabilities();
      };
    },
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

import { createReadResource, type ReadResource } from 'temporal-svelte';
import {
  operationCapabilitiesOperation,
  type OperationTransport,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import {
  capabilityKind,
  type CapabilityEntry,
  type CapabilityKind,
} from '../../../lib/capability.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';

export type DeleteVerdict = {
  entry: CapabilityEntry;
  kind: CapabilityKind;
  observedAt: number;
};

export type DeleteCapabilities = {
  verdicts: Record<string, DeleteVerdict>;
  /** Namespaces the host could not check, which the page says out loud. */
  unanswered: string[];
};

/**
 * What `connection.capabilities` reports for `namespace.delete` on each named namespace. The host
 * checks a call against the one namespace the request names, so each namespace is its own check
 * and the checks run side by side. A namespace the host could not answer for has no verdict, and
 * the page then holds nothing back for it and lists it as unchecked: a missing answer is not a refusal.
 */
export function createDeleteCapabilities(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  names: () => readonly string[];
}): ReadResource<DeleteCapabilities> {
  const scopeKey = () => scopeKeyOf(options.transport(), options.scope());
  return createReadResource<
    { scope: string; names: readonly string[] },
    DeleteCapabilities
  >({
    operationId: operationCapabilitiesOperation.descriptor.id,
    readInput: () => ({ scope: scopeKey(), names: options.names() }),
    key: ({ scope, names }) => JSON.stringify([scope, 'capabilities', names]),
    scopeKey: ({ scope }) => scope,
    shouldReadAutomatically: ({ names }) => names.length > 0,
    read: async ({ names }, signal) => {
      const answers = await Promise.all(
        names.map(async (namespace) => {
          try {
            const answer = await options.transport().execute(
              operationCapabilitiesOperation,
              {
                namespace,
                checks: [
                  { operation: 'namespace.delete', input: { namespace } },
                ],
              },
              { signal },
            );
            const entry = answer.checks[0];
            return entry === undefined
              ? ([namespace, undefined] as const)
              : ([
                  namespace,
                  {
                    entry,
                    kind: capabilityKind(entry),
                    observedAt: answer.observedAt,
                  },
                ] as const);
          } catch (cause) {
            if (signal.aborted) throw cause;
            return [namespace, undefined] as const;
          }
        }),
      );
      return {
        verdicts: Object.fromEntries(
          answers.filter(
            (answer): answer is [string, DeleteVerdict] =>
              answer[1] !== undefined,
          ),
        ),
        unanswered: answers
          .filter(([, verdict]) => verdict === undefined)
          .map(([namespace]) => namespace),
      };
    },
    freshness: { staleAfterMs: 60_000 },
  });
}

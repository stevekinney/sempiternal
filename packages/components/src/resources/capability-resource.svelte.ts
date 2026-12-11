import type { ReadResource } from 'temporal-svelte';
import { operationCapabilitiesOperation } from 'sempiternal-web';
import type { OperationTransport } from 'sempiternal-web';
import {
  capabilityKind,
  type CapabilityEntry,
  type CapabilityKind,
} from '../lib/capability.js';
import type { TemporalUiScope } from '../host/types.js';
import { createReadOperation } from './read-operation.svelte.js';

export type ProposedCall = { operation: string; input: unknown };

export type CapabilityVerdict = {
  /** The host's entry for the call; absent when the host's answer left the call out. */
  entry?: CapabilityEntry;
  kind: CapabilityKind;
  observedAt: number;
};

/**
 * The verdict for one proposed operation in a capability answer: `undefined` only until the host
 * has answered. A call the answer leaves out is `unknown`, so no page waits on an entry that will
 * never come.
 */
export function verdictIn(
  result:
    { data: { observedAt: number; checks: CapabilityEntry[] } } | undefined,
  operation: string,
): CapabilityVerdict | undefined {
  if (result === undefined) return undefined;
  const entry = result.data.checks.find(
    (candidate) => candidate.operation === operation,
  );
  return entry === undefined
    ? { kind: 'unknown', observedAt: result.data.observedAt }
    : {
        entry,
        kind: capabilityKind(entry),
        observedAt: result.data.observedAt,
      };
}

/**
 * What `connection.capabilities` reports for the exact calls a page proposes (up to twenty), so a
 * control that cannot work renders its reason instead of disappearing. Reads the entry for the
 * proposed call named by `operation`.
 */
export function createCapabilityResource(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  calls: () => ProposedCall[];
}) {
  const resource: ReadResource<{
    observedAt: number;
    checks: CapabilityEntry[];
  }> = createReadOperation({
    operation: operationCapabilitiesOperation,
    transport: options.transport,
    scope: options.scope,
    readInput: () => ({
      namespace: options.scope().namespace ?? '',
      checks: options
        .calls()
        .map(({ operation, input }) => ({ operation, input: input as never })),
    }),
    enabled: () =>
      options.scope().namespace !== undefined && options.calls().length > 0,
  });
  return {
    resource,
    /** The verdict for one proposed operation, or `undefined` until the host has answered. */
    verdict(operation: string): CapabilityVerdict | undefined {
      return verdictIn(resource.result, operation);
    },
  };
}

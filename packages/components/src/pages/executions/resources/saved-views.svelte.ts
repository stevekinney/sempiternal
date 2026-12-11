import { createReadResource, type ReadResource } from 'temporal-svelte';
import type { OperationTransport } from 'sempiternal-web';
import {
  capabilityCopy,
  type CapabilityKind,
} from '../../../lib/capability.js';
import type { TemporalUiScope } from '../../../host/types.js';
import { createCapabilityResource } from '../../../resources/capability-resource.svelte.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';
import { listViews } from '../operations.js';

const pageLimit = 20;

/** Every saved view name in the namespace, following the cursor until the host has no more. */
function createViewNames(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  enabled: () => boolean;
}): ReadResource<{ names: string[]; truncated: boolean }> {
  // The gate is part of the key, so the read starts when the host's answer arrives.
  return createReadResource<
    { scope: string; open: boolean },
    { names: string[]; truncated: boolean }
  >({
    operationId: listViews.descriptor.id,
    readInput: () => ({
      scope: scopeKeyOf(options.transport(), options.scope()),
      open: options.enabled(),
    }),
    key: ({ scope, open }) =>
      JSON.stringify([scope, listViews.descriptor.id, open]),
    scopeKey: ({ scope }) => scope,
    shouldReadAutomatically: ({ open }) => open,
    read: async (_input, signal) => {
      const names: string[] = [];
      let after: string | undefined;
      let pages = 0;
      do {
        const page = await options.transport().execute(
          listViews,
          {
            namespace: options.scope().namespace ?? '',
            ...(after === undefined ? {} : { after }),
          },
          { signal },
        );
        names.push(...page.names);
        after = page.next;
        pages += 1;
      } while (after !== undefined && pages < pageLimit);
      return { names, truncated: after !== undefined };
    },
  });
}

/**
 * What the host says about saved views, and the names it lists. The host reports whether it has a
 * views directory through `connection.capabilities` for `view.list`; a host without one has no
 * views, and the page says what enables them instead of offering controls that cannot work.
 */
export function createSavedViews(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
}) {
  const capabilities = createCapabilityResource({
    transport: options.transport,
    scope: options.scope,
    calls: () => [
      {
        operation: listViews.descriptor.id,
        input: { namespace: options.scope().namespace ?? '' },
      },
    ],
  });
  const verdict = () => capabilities.verdict(listViews.descriptor.id);
  const kind = (): CapabilityKind | undefined => verdict()?.kind;
  /** The host has no views directory, so views cannot be listed, saved or run. */
  const notConfigured = () => {
    const current = kind();
    return current === 'host-configuration' || current === 'not-installed';
  };
  /** Held back for another reason, which the page shows as that reason. */
  const held = () => {
    const current = kind();
    return (
      current !== undefined &&
      !notConfigured() &&
      capabilityCopy[current].blocks
    );
  };
  /** The check answered (or could not be read, in which case the list itself is the test). */
  const ready = () =>
    (verdict() !== undefined ||
      capabilities.resource.initialError !== undefined) &&
    !notConfigured() &&
    !held();
  const names = createViewNames({
    transport: options.transport,
    scope: options.scope,
    enabled: ready,
  });
  return {
    capabilities,
    names,
    kind,
    verdict,
    notConfigured,
    held,
    ready,
    /** Whether the capability check is still waiting for the host. */
    get pending() {
      return (
        verdict() === undefined &&
        capabilities.resource.initialError === undefined
      );
    },
    activate() {
      const stopCapabilities = capabilities.resource.activate();
      const stopNames = names.activate();
      return () => {
        stopCapabilities();
        stopNames();
      };
    },
  };
}

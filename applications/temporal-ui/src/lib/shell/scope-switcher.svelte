<script lang="ts">
  import { Dropdown } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import type { ConnectionProfile } from '#lib/server/profiles.js';
  import { createNamespaceListResource } from './namespace-list.svelte.js';

  let {
    profiles,
    connectionId,
    namespace,
    onChooseConnection,
    onChooseNamespace,
  }: {
    profiles: ConnectionProfile[];
    connectionId: string | undefined;
    namespace: string | undefined;
    onChooseConnection: (connectionId: string) => void;
    onChooseNamespace: (namespace: string) => void;
  } = $props();

  const transport = getTemporalTransport();
  const namespaces = createNamespaceListResource({
    transport,
    connectionId: () => connectionId ?? '',
  });

  $effect(() =>
    connectionId === undefined ? undefined : namespaces.activate(),
  );

  // Keep the current namespace choosable while the list loads or when the read fails.
  const names = $derived.by(() => {
    const listed = namespaces.result?.data.names ?? [];
    return namespace !== undefined && !listed.includes(namespace)
      ? [namespace, ...listed]
      : listed;
  });
  const status = $derived(
    namespaces.initialError !== undefined
      ? 'Namespaces could not be listed'
      : namespaces.isInitialLoading
        ? 'Loading namespaces'
        : undefined,
  );
</script>

<!-- The header names only the namespace, the scope a person works in and switches most. The
     connection is chosen far less often, so it is not in the header: it is the second group of the
     namespace menu, shown when there is more than one, and the page rail leads back up to it. Before a
     connection is chosen, the page itself is the connection chooser and the header shows no scope. -->
{#if connectionId !== undefined}
  <nav class="scope" aria-label="Scope">
    <Dropdown id="scope-namespace">
      <Dropdown.Trigger
        variant="ghost"
        size="sm"
        aria-label={`Namespace: ${namespace ?? 'none chosen'}`}
      >
        <span
          class="label"
          class:identifier={namespace !== undefined}
          title={namespace}
        >
          {namespace ?? 'Choose a namespace'}
        </span>
      </Dropdown.Trigger>
      <Dropdown.Menu>
        <Dropdown.Group ariaLabelledby="scope-namespace-label">
          <Dropdown.Label id="scope-namespace-label">Namespace</Dropdown.Label>
          {#each names as name (name)}
            <Dropdown.Item
              itemRole="menuitemradio"
              checked={name === namespace}
              onclick={() => name !== namespace && onChooseNamespace(name)}
            >
              <span class="identifier">{name}</span>
            </Dropdown.Item>
          {/each}
          {#if status !== undefined}
            <Dropdown.Item disabled>{status}</Dropdown.Item>
          {/if}
        </Dropdown.Group>
        {#if profiles.length > 1}
          <Dropdown.Separator />
          <Dropdown.Group ariaLabelledby="scope-connection-label">
            <Dropdown.Label id="scope-connection-label">
              Connection
            </Dropdown.Label>
            {#each profiles as profile (profile.id)}
              {#if profile.error === undefined}
                <Dropdown.Item
                  itemRole="menuitemradio"
                  checked={profile.id === connectionId}
                  onclick={() =>
                    profile.id !== connectionId &&
                    onChooseConnection(profile.id)}
                >
                  <span class="identifier">{profile.id}</span>
                </Dropdown.Item>
              {:else}
                <Dropdown.Item
                  itemRole="menuitemradio"
                  checked={false}
                  disabled
                  disabledReason={profile.error}
                >
                  <span class="identifier">{profile.id}</span>
                </Dropdown.Item>
              {/if}
            {/each}
          </Dropdown.Group>
        {/if}
      </Dropdown.Menu>
    </Dropdown>
  </nav>
{/if}

<style>
  /* The scope is one compact trigger beside the brand. It gives way to an ellipsis when the header
     is full, so a long namespace never runs under the menu button. */
  .scope {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    min-inline-size: 0;
  }
  .scope :global(#scope-namespace) {
    min-inline-size: 0;
  }
  .scope :global(.cinder-dropdown-trigger) {
    max-inline-size: 100%;
  }
  .label {
    display: block;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* A namespace and a profile name are identifiers, so they are set in monospace, as they are
     everywhere else the app prints one. */
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
  }
  /* When the header has little room in text units (large text on a phone), the scope takes a row of
     its own under the brand, and a long name wraps rather than hiding behind an ellipsis. The width
     is the shell's, where the reason for it is written. */
  @container app-shell (inline-size < 15.5rem) {
    .scope {
      grid-area: 2 / 1 / auto / -1;
    }
    .label {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>

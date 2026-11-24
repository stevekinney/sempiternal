<script lang="ts">
  import { Dropdown, Text } from '@lostgradient/cinder';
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

<nav
  class="scope"
  class:with-namespace={connectionId !== undefined}
  aria-label="Scope"
>
  <Dropdown id="scope-connection">
    <Dropdown.Trigger
      variant="ghost"
      size="sm"
      aria-label={`Connection: ${connectionId ?? 'none chosen'}`}
    >
      <span class="label">{connectionId ?? 'Choose a connection'}</span>
    </Dropdown.Trigger>
    <Dropdown.Menu>
      <Dropdown.Label id="scope-connection-label">Connection</Dropdown.Label>
      {#each profiles as profile (profile.id)}
        {#if profile.error === undefined}
          <Dropdown.Item
            itemRole="menuitemradio"
            checked={profile.id === connectionId}
            onclick={() =>
              profile.id !== connectionId && onChooseConnection(profile.id)}
          >
            {profile.id}
          </Dropdown.Item>
        {:else}
          <Dropdown.Item
            itemRole="menuitemradio"
            checked={false}
            disabled
            disabledReason={profile.error}
          >
            {profile.id}
          </Dropdown.Item>
        {/if}
      {/each}
    </Dropdown.Menu>
  </Dropdown>
  {#if connectionId !== undefined}
    <Text variant="body" as="span" class="separator" aria-hidden="true">/</Text>
    <Dropdown id="scope-namespace">
      <Dropdown.Trigger
        variant="ghost"
        size="sm"
        aria-label={`Namespace: ${namespace ?? 'none chosen'}`}
      >
        <span class="label">{namespace ?? 'Choose a namespace'}</span>
      </Dropdown.Trigger>
      <Dropdown.Menu>
        <Dropdown.Label id="scope-namespace-label">Namespace</Dropdown.Label>
        {#each names as name (name)}
          <Dropdown.Item
            itemRole="menuitemradio"
            checked={name === namespace}
            onclick={() => name !== namespace && onChooseNamespace(name)}
          >
            {name}
          </Dropdown.Item>
        {/each}
        {#if status !== undefined}
          <Dropdown.Item disabled>{status}</Dropdown.Item>
        {/if}
      </Dropdown.Menu>
    </Dropdown>
  {/if}
</nav>

<style>
  .scope {
    display: flex;
    align-items: center;
    gap: 0;
    min-inline-size: 0;
  }
  /* On a phone the brand and the menu button leave about 190 px, which "Choose a namespace" plus a
     connection does not fit. The namespace segment gives way and ends in an ellipsis, so the scope
     never runs under the menu button; the connection keeps its name up to half the control. */
  .scope.with-namespace :global(#scope-connection) {
    flex: 0 0 auto;
    min-inline-size: 0;
    max-inline-size: 50%;
  }
  .scope :global(#scope-namespace) {
    flex: 0 1 auto;
    min-inline-size: 0;
  }
  .scope :global(.cinder-dropdown-trigger) {
    max-inline-size: 100%;
  }
  .label {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .scope :global(.separator) {
    flex: none;
    color: var(--cinder-text-muted);
    /* The slash sits flush between the two trigger faces, so each word is one trigger padding away
       from it on either side. Pulling it in further would make the two triggers overlap. */
    user-select: none;
  }
</style>

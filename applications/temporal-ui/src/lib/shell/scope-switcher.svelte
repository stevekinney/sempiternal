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
      <span class="face">
        <span class="kind">Connection</span>
        <span
          class="label"
          class:identifier={connectionId !== undefined}
          title={connectionId}
        >
          {connectionId ?? 'Choose one'}
        </span>
      </span>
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
        <span class="face">
          <span class="kind">Namespace</span>
          <span
            class="label"
            class:identifier={namespace !== undefined}
            title={namespace}
          >
            {namespace ?? 'Choose one'}
          </span>
        </span>
      </Dropdown.Trigger>
      <Dropdown.Menu>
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
      </Dropdown.Menu>
    </Dropdown>
  {/if}
</nav>

<style>
  /* The scope takes the header's free room, so the connection's half below is half of that room
     and a name is cut only when the header is full, not when the scope is merely as wide as its
     own content. */
  .scope {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: 0;
    min-inline-size: 0;
  }
  /* On a phone the brand and the menu button leave about 190 px, which a namespace name plus a
     connection does not always fit. The namespace segment gives way and ends in an ellipsis, so the scope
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
  /* The trigger's face is two lines: the kind of thing it switches, small and muted, over its name.
     Stacked, the kind costs height and not width, so both segments still fit a phone's header. */
  .face {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-inline-size: 0;
    line-height: 1.15;
    text-align: start;
  }
  .kind {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
    max-inline-size: 100%;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .label {
    max-inline-size: 100%;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* A profile name and a namespace are identifiers, so they are set in monospace, as they are
     everywhere else the app prints one. */
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
  }
  .scope :global(.separator) {
    flex: none;
    color: var(--cinder-text-muted);
    user-select: none;
    /* The separator has its own room: a trigger's hover fill and focus ring stay a full step clear
       of the slash on both sides, so neither touches it. */
    margin-inline: var(--cinder-space-3);
  }
  /* On a phone the brand mark, the two segments and the menu button share 358px, and the full
     placeholder "Choose one" needs the room: the slash keeps a step of space-2 (8px) each
     side, which still keeps a trigger's hover fill and focus ring clear of it. */
  @media (max-width: 479px) {
    .scope :global(.separator) {
      margin-inline: var(--cinder-space-2);
    }
  }
  @media (max-width: 22rem) {
    .scope :global(.cinder-dropdown-trigger) {
      column-gap: var(--cinder-space-1);
      padding-inline: var(--cinder-space-1);
    }
    .label:not(.identifier) {
      white-space: normal;
    }
  }
  @container temporal-shell (width <= 18em) or ((width > 400px) and (width <= 28em)) {
    .scope {
      display: grid;
      gap: var(--cinder-space-1);
    }
    .scope.with-namespace :global(#scope-connection) {
      max-inline-size: 100%;
    }
    .scope :global(.separator) {
      display: none;
    }
    .scope :global(.cinder-dropdown-trigger) {
      column-gap: var(--cinder-space-1);
      padding-inline: 0;
    }
    .label:not(.identifier) {
      overflow-wrap: anywhere;
      white-space: normal;
    }
  }
</style>

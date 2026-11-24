<script lang="ts">
  import {
    EmptyState,
    GroupedList,
    GroupedListItem,
    Section,
  } from '@lostgradient/cinder';
  import { getTemporalUiHost, resolveLink } from '../../../host/index.js';
  import type { ProfileReads } from '../profile-reads.svelte.js';
  import type { ConnectionProfile } from '../types.js';

  let {
    profile,
    reads,
  }: {
    profile: ConnectionProfile | undefined;
    reads: ProfileReads | undefined;
  } = $props();

  const host = getTemporalUiHost();
  const maximum = 8;

  // The namespaces this connection lists, the one remembered here first. Only registered ones can
  // be opened.
  const entries = $derived.by(() => {
    if (profile === undefined) return [];
    const listed = (reads?.namespaces.result?.data.entries ?? [])
      .map((entry) => entry.namespaceInfo)
      .filter((info) => info.state === 'registered');
    const remembered = listed.filter(
      (info) => info.name === profile.rememberedNamespace,
    );
    const others = listed.filter(
      (info) => info.name !== profile.rememberedNamespace,
    );
    return [...remembered, ...others].slice(0, maximum);
  });
</script>

<Section title="Recent namespaces" level={2}>
  {#if profile === undefined || entries.length === 0}
    <EmptyState
      title="No namespaces to show"
      description="This connection has not listed a namespace you can open yet."
    />
  {:else}
    <GroupedList>
      {#each entries as info (info.name)}
        <GroupedListItem
          href={resolveLink(host().links, 'attention', {
            connectionId: profile.id,
            namespace: info.name,
          })}
        >
          {#snippet title()}<code class="name">{info.name}</code>{/snippet}
          {#snippet subtitle()}{profile.id}{/snippet}
          {#snippet trailing()}{info.name === profile.rememberedNamespace
              ? 'Last used'
              : ''}{/snippet}
        </GroupedListItem>
      {/each}
    </GroupedList>
  {/if}
</Section>

<style>
  .name {
    font-family: var(--cinder-font-mono);
  }
</style>

<script lang="ts">
  import {
    GroupedList,
    GroupedListItem,
    Section,
    Text,
  } from '@lostgradient/cinder';
  import StateGate from '../../../components/state-gate.svelte';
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

  // The list is on its way while the connection's namespaces have neither arrived nor failed, and
  // the doctor has not shown the server cannot be read. Until then the section holds the shape of a
  // short list and says nothing is listed only once that is true.
  const loading = $derived.by(() => {
    if (profile === undefined || reads === undefined) return false;
    if (profile.error !== undefined) return false;
    if (
      reads.namespaces.result !== undefined ||
      reads.namespaces.initialError !== undefined
    )
      return false;
    if (reads.doctor.initialError !== undefined) return false;
    return reads.doctor.result === undefined || reads.reachable;
  });
</script>

<Section title="Recent namespaces" level={2}>
  {#if loading}
    <StateGate
      state="loading"
      noun="recent namespaces"
      shape={{ kind: 'grouped', rows: 3 }}
    />
  {:else if profile === undefined || entries.length === 0}
    <Text variant="caption" as="p">
      This connection has not listed a namespace you can open yet.
    </Text>
  {:else}
    <!-- The connection is stated once here, so no row repeats it. -->
    <div class="recent">
      <Text variant="caption" as="p">
        On connection <code class="name">{profile.id}</code>.
      </Text>
      <GroupedList>
        {#each entries as info (info.name)}
          <GroupedListItem
            href={resolveLink(host().links, 'attention', {
              connectionId: profile.id,
              namespace: info.name,
            })}
          >
            {#snippet title()}<code class="name">{info.name}</code>{/snippet}
            {#snippet trailing()}{info.name === profile.rememberedNamespace
                ? 'Last used'
                : ''}{/snippet}
          </GroupedListItem>
        {/each}
      </GroupedList>
    </div>
  {/if}
</Section>

<style>
  .recent {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .name {
    font-family: var(--cinder-font-mono);
  }
</style>

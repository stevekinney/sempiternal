<script lang="ts">
  import { Badge, Link, Section } from '@lostgradient/cinder';
  import Address from '../../../components/address.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost, resolveLink } from '../../../host/index.js';
  import { failingCheck, namespaceStateWord } from '../operations.js';
  import type { ProfileReads } from '../profile-reads.svelte.js';
  import type { ConnectionProfile } from '../types.js';

  let {
    profiles,
    reads,
  }: {
    profiles: ConnectionProfile[];
    reads: Map<string, ProfileReads>;
  } = $props();

  const host = getTemporalUiHost();

  type Health = { word: string; detail: string };

  // The doctor decides Healthy or Failed. A server that answers its health check with anything
  // but serving is Unknown, and a doctor that has not answered yet is Checking, never Healthy.
  function healthOf(profile: ConnectionProfile): Health {
    if (profile.error !== undefined)
      return { word: 'Failed', detail: 'Profile could not be read' };
    const profileReads = reads.get(profile.id);
    const doctor = profileReads?.doctor;
    if (doctor?.initialError !== undefined)
      return { word: 'Unknown', detail: 'Doctor did not answer' };
    const report = doctor?.result?.data;
    if (report === undefined) return { word: 'Checking', detail: '' };
    if (!report.ok) {
      const failing = failingCheck(report);
      return {
        word: 'Failed',
        detail: failing === undefined ? '' : `${failing.label} check`,
      };
    }
    const health = profileReads?.health.result?.data;
    return health !== undefined && health.status !== 'serving'
      ? { word: 'Unknown', detail: `Health check: ${health.status}` }
      : { word: 'Healthy', detail: '' };
  }

  const versionOf = (profileReads: ProfileReads | undefined) =>
    profileReads?.systemInformation.result?.data.serverVersion ||
    profileReads?.clusterInformation.result?.data.serverVersion ||
    'Not known';

  const rows = $derived(
    profiles.map((profile) => {
      const profileReads = reads.get(profile.id);
      const health = healthOf(profile);
      const entries = profileReads?.namespaces.result?.data.entries ?? [];
      return {
        id: profile.id,
        name: profile.id,
        nameHref:
          health.word === 'Healthy'
            ? (resolveLink(host().links, 'namespaces', {
                connectionId: profile.id,
              }) ?? '')
            : '',
        address: profile.address,
        health: health.word,
        healthDetail: health.detail,
        version: versionOf(profileReads),
        namespaces: entries.map((entry) => ({
          name: entry.namespaceInfo.name,
          state: entry.namespaceInfo.state,
          href:
            entry.namespaceInfo.state === 'registered'
              ? (resolveLink(host().links, 'attention', {
                  connectionId: profile.id,
                  namespace: entry.namespaceInfo.name,
                }) ?? '')
              : '',
        })),
      };
    }),
  );
</script>

<Section title="Servers" level={2}>
  <FitTable
    caption="Servers"
    columns={[
      { key: 'name', label: 'Server', rowHeader: true },
      { key: 'address', label: 'Address', custom: true },
      { key: 'health', label: 'Health', custom: true },
      { key: 'version', label: 'Temporal', custom: true },
      { key: 'namespaces', label: 'Namespaces', custom: true },
    ]}
    {rows}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'address'}
        <Address value={String(value)} label="Copy address" />
      {:else if key === 'health'}
        <span class="inline">
          <StatusBadge word={String(value)} />{#if row.healthDetail}<span
              class="muted"
            >
              {row.healthDetail}
            </span>{/if}
        </span>
      {:else if key === 'version'}
        <Badge size="sm" monospace>{String(value)}</Badge>
      {:else if key === 'namespaces'}
        {@const names = value as {
          name: string;
          state: string;
          href: string;
        }[]}
        {#if names.length}
          <span class="inline">
            {#each names as namespace (namespace.name)}
              {#if namespace.href}
                <Link href={namespace.href}>
                  <code class="name">{namespace.name}</code>
                </Link>
              {:else}
                <span class="inline">
                  <code class="name">{namespace.name}</code><StatusBadge
                    word={namespaceStateWord(namespace.state)}
                  />
                </span>
              {/if}
            {/each}
          </span>
        {:else}
          <span class="muted">Not known until it answers</span>
        {/if}
      {/if}
    {/snippet}
  </FitTable>
</Section>

<style>
  .inline {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .name {
    font-family: var(--cinder-font-mono);
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

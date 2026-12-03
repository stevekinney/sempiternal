<script lang="ts">
  import { Badge, Link, Section, Skeleton } from '@lostgradient/cinder';
  import Address from '../../../components/address.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost, resolveLink } from '../../../host/index.js';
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

  // The Health cell is one badge, so a row stays one line tall. What a failure was is said once, in
  // the doctor report under its profile. The doctor decides Healthy or Failed. A server that
  // answers its health check with anything but serving is Unknown, and a doctor that has not
  // answered yet is Checking, never Healthy.
  function healthOf(profile: ConnectionProfile): string {
    if (profile.error !== undefined) return 'Failed';
    const profileReads = reads.get(profile.id);
    const doctor = profileReads?.doctor;
    if (doctor?.initialError !== undefined) return 'Unknown';
    const report = doctor?.result?.data;
    if (report === undefined) return 'Checking';
    if (!report.ok) return 'Failed';
    const health = profileReads?.health.result?.data;
    if (health === undefined || health.status === 'serving') return 'Healthy';
    return health.status === 'not-serving' ? 'Failed' : 'Unknown';
  }

  // Why a row has no namespaces to list. A refusal is a different answer from a server that has
  // not answered, and from one that answered with none.
  function namespacesNote(profileReads: ProfileReads | undefined): string {
    const failure = profileReads?.namespaces.initialError;
    if (failure !== undefined)
      return failure.code === 'FORBIDDEN'
        ? 'Listing not allowed'
        : 'Could not be listed';
    return 'Not known';
  }

  const versionOf = (profileReads: ProfileReads | undefined) =>
    profileReads?.systemInformation.result?.data.serverVersion ||
    profileReads?.clusterInformation.result?.data.serverVersion ||
    undefined;

  /**
   * Whether a read that follows the doctor is still on its way: the doctor has not answered, or it
   * showed the server is reachable and the read has not settled. A row shows a placeholder for the
   * value in that time, as tall as the value, so nothing moves when the value arrives.
   */
  function pending(
    profile: ConnectionProfile,
    profileReads: ProfileReads | undefined,
    settled: boolean,
  ): boolean {
    if (profile.error !== undefined) return false;
    const doctor = profileReads?.doctor;
    if (doctor?.initialError !== undefined) return false;
    if (doctor?.result === undefined) return true;
    return profileReads?.reachable === true && !settled;
  }

  const rows = $derived(
    profiles.map((profile) => {
      const profileReads = reads.get(profile.id);
      const health = healthOf(profile);
      const namespaces = profileReads?.namespaces;
      const entries = namespaces?.result?.data.entries ?? [];
      return {
        id: profile.id,
        name: profile.id,
        nameHref:
          health === 'Healthy'
            ? (resolveLink(host().links, 'namespaces', {
                connectionId: profile.id,
              }) ?? '')
            : '',
        address: profile.address,
        health,
        version: versionOf(profileReads) ?? null,
        versionPending: pending(
          profile,
          profileReads,
          profileReads?.systemInformation.result !== undefined ||
            profileReads?.clusterInformation.result !== undefined ||
            profileReads?.systemInformation.initialError !== undefined,
        ),
        count: namespaces?.result === undefined ? null : entries.length,
        namespacesHref:
          resolveLink(host().links, 'namespaces', {
            connectionId: profile.id,
          }) ?? '',
        namespacesNote: namespacesNote(profileReads),
        namespacesPending: pending(
          profile,
          profileReads,
          namespaces?.result !== undefined ||
            namespaces?.initialError !== undefined,
        ),
      };
    }),
  );
</script>

<Section title="Servers" level={2}>
  <FitTable
    caption="Servers"
    columns={[
      {
        key: 'name',
        label: 'Server',
        rowHeader: true,
        identifier: true,
        custom: true,
        sizing: 'content',
      },
      { key: 'address', label: 'Address', custom: true, sizing: 'content' },
      { key: 'health', label: 'Health', custom: true, sizing: 'content' },
      { key: 'version', label: 'Temporal', custom: true, sizing: 'content' },
      {
        key: 'namespaces',
        label: 'Namespaces',
        custom: true,
        sizing: 'content',
      },
    ]}
    {rows}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'name'}
        <span class="once">
          {#if row.nameHref}<Link href={String(row.nameHref)}>
              <code class="profile">{String(row.name)}</code>
            </Link>{:else}<code class="profile">{String(row.name)}</code>{/if}
        </span>
      {:else if key === 'address'}
        <Address value={String(value)} label="Copy address" nowrap />
      {:else if key === 'health'}
        <span class="once"><StatusBadge word={String(value)} /></span>
      {:else if key === 'version'}
        {#if row.versionPending}
          <span class="once"><Skeleton width="4rem" height="1rem" /></span>
        {:else if value === null}
          <span class="muted once">Not known</span>
        {:else}
          <span class="once">
            <Badge size="sm" monospace>{String(value)}</Badge>
          </span>
        {/if}
      {:else if key === 'namespaces'}
        <!-- A count that links to the connection's Namespaces page, so the cell is one line however
             many namespaces there are. -->
        {#if row.count !== null}
          <span class="once">
            {#if row.namespacesHref}<Link href={String(row.namespacesHref)}>
                {row.count}
                {row.count === 1 ? 'namespace' : 'namespaces'}
              </Link>{:else}{row.count}
              {row.count === 1 ? 'namespace' : 'namespaces'}{/if}
          </span>
        {:else if row.namespacesPending}
          <span class="once"><Skeleton width="6rem" height="1rem" /></span>
        {:else}
          <span class="muted once">{row.namespacesNote}</span>
        {/if}
      {/if}
    {/snippet}
  </FitTable>
</Section>

<style>
  /* A servers row is one line tall: its short cells never wrap. */
  .once {
    white-space: nowrap;
  }
  .profile {
    font-family: var(--cinder-font-mono);
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

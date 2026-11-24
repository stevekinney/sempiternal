<script lang="ts">
  // The connection chooser: every server this host knows, whether it answers, what it can do from
  // here, and the doctor's report for each profile. The host passes the profiles and a way to reach
  // each connection, because the gateway answers for one connection at a time and cannot list them.
  import { PageHeader } from '@lostgradient/cinder';
  import { SvelteMap } from 'svelte/reactivity';
  import type { OperationTransport } from 'temporal-web';
  import { getTemporalUiHost } from '../../host/index.js';
  import CapabilitiesSection from './components/capabilities-section.svelte';
  import DoctorSection from './components/doctor-section.svelte';
  import ProfileProbe from './components/profile-probe.svelte';
  import RecentNamespacesSection from './components/recent-namespaces-section.svelte';
  import ServersSection from './components/servers-section.svelte';
  import type { ProfileReads } from './profile-reads.svelte.js';
  import type { ConnectionProfile } from './types.js';

  let {
    profiles,
    transportFor,
    profilesFile,
  }: {
    profiles: ConnectionProfile[];
    /** The transport for one connection, so a read for it carries that connection's scope. */
    transportFor: (connectionId: string) => OperationTransport;
    /** Where the profiles come from, when the host knows. */
    profilesFile?: string;
  } = $props();

  const host = getTemporalUiHost();
  const reads = new SvelteMap<string, ProfileReads>();
  // The connection the rest of the page is about: the one the host scoped this page to.
  const selected = $derived(
    profiles.find((profile) => profile.id === host().scope.connectionId) ??
      profiles[0],
  );
</script>

<div class="connections">
  <PageHeader
    headingLevel={1}
    title="Connections"
    description="Choose a Temporal server."
  />

  {#each profiles as profile (profile.id)}
    <ProfileProbe
      {profile}
      transport={transportFor(profile.id)}
      onreads={(created) => reads.set(profile.id, created)}
    />
  {/each}

  <ServersSection {profiles} {reads} />

  {#if selected !== undefined}
    <CapabilitiesSection
      profile={selected}
      transport={transportFor(selected.id)}
    />
  {/if}

  <DoctorSection {profiles} {reads} {selected} {profilesFile} />

  <RecentNamespacesSection
    profile={selected}
    reads={selected === undefined ? undefined : reads.get(selected.id)}
  />
</div>

<style>
  /* The page keeps its place in the layout: the wrapper only gives the rules below a scope. */
  .connections {
    display: contents;
  }

  /* A phone shows each table row as a plain row between two hairlines, with no surface. Cinder
     insets the row's text 16px from those hairlines, which left it 16px in from the heading above
     it. The text takes the heading's edge and the hairlines run from the heading's edge. */
  .connections
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__body
        .cinder-table__row
    ) {
    padding-inline: 0;
  }
</style>

<script lang="ts">
  // Renders nothing. A read resource must be created while a component initializes, and the page
  // draws one profile across three sections, so each profile gets one probe that creates its reads
  // and hands them to the page.
  import { untrack } from 'svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import {
    createProfileReads,
    type ProfileReads,
  } from '../profile-reads.svelte.js';
  import type { ConnectionProfile } from '../types.js';

  let {
    profile,
    transport,
    onreads,
  }: {
    profile: ConnectionProfile;
    transport: OperationTransport;
    onreads: (reads: ProfileReads) => void;
  } = $props();

  const reads = createProfileReads({
    profile: () => profile,
    transport: () => transport,
  });
  $effect.pre(() => {
    onreads(reads);
  });

  // Activating reads each resource's state, which this effect must not depend on: when the doctor
  // answers, the effect would re-run, release every lease and abort the dependent reads that the
  // answer just started.
  $effect(() => untrack(() => reads.activate()));
  $effect(() => {
    // Starting a read touches the resource's own state, which this effect must not depend on.
    if (reads.reachable) untrack(() => reads.readDependents());
  });
</script>

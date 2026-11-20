<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    createKitLiveQueryResource,
    createRemoteResource,
  } from 'temporal-svelte/kit';
  import { workflowOperations } from 'temporal-gateway';
  import type { PageProps } from './$types';
  import { observeFixture } from './live.remote.js';
  import { searchWorkflows } from './search.remote.js';

  let { data }: PageProps = $props();
  let hydrated = $state(false);
  onMount(() => {
    hydrated = true;
  });
  const remote = createRemoteResource({
    operation: workflowOperations.search,
    readInput: () => ({
      criteria: data.finiteCriteria,
      scopeKey: data.finiteScope,
    }),
    key: ({ criteria }) => JSON.stringify(criteria),
    scopeKey: (input) => input.scopeKey,
    query: searchWorkflows,
    initial: untrack(() => data.finiteSeed),
  });
  const failure = $derived(
    remote.resource.initialError ?? remote.resource.refreshError,
  );
  let refreshRejected = $state(false);
  onDestroy(remote.resource.dispose);

  let query = $state<string>();
  let scopeKey = $state<string>();
  let diagnostics = $state<{ starts: string[]; closes: string[] }>();
  const readInput = () => ({
    ...data.liveInput,
    criteria: {
      ...data.liveInput.criteria,
      query: query ?? data.liveInput.criteria.query,
    },
    scopeKey: scopeKey ?? data.liveInput.scopeKey,
  });
  const key = (input: ReturnType<typeof readInput>) =>
    JSON.stringify([input.fixtureId, input.criteria]);
  const live = createKitLiveQueryResource({
    operationId: 'fixture.observe',
    readInput,
    key,
    scopeKey: (input) => input.scopeKey,
    query: (input, resume) => observeFixture({ ...input, resume }),
    initial: untrack(() => ({
      key: key(data.liveInput),
      scopeKey: data.liveInput.scopeKey,
      ...data.liveSeed,
    })),
    maxEntries: 4,
    windowMilliseconds: 2_500,
  });
  onDestroy(live.dispose);

  async function inspectLiveFixture() {
    const response = await fetch(
      `/remote?fixture=${data.liveInput.fixtureId}`,
      {
        headers: { accept: 'application/json' },
      },
    );
    if (!response.ok) throw new Error('Fixture diagnostics unavailable');
    diagnostics = await response.json();
  }

  async function refreshRemote() {
    refreshRejected = false;
    try {
      await remote.resource.refresh();
    } catch {
      refreshRejected = true;
    }
  }
</script>

<main>
  <h1>Finite remote query fixture</h1>
  <ul>
    {#each remote.resource.result?.data.entries ?? [] as { execution } (execution.runId)}
      <li>{execution.workflowId}</li>
    {/each}
  </ul>
  {#if failure}
    <p
      role="alert"
      data-failure={JSON.stringify(failure)}
      data-rejected={refreshRejected}
    >
      {failure.code}: {failure.message}
    </p>
  {/if}
  <button disabled={!hydrated} onclick={refreshRemote}>Refresh remote</button>
</main>

<section aria-label="Live remote query fixture">
  <ul aria-label="Live entries">
    {#each live.result?.data.entries ?? [] as entry (entry)}
      <li>{entry}</li>
    {/each}
  </ul>
  <output aria-label="Live status">{live.status}</output>
  <output aria-label="Live connection">
    {live.connected ? 'connected' : 'disconnected'}
  </output>
  <output aria-label="Next offset">{live.result?.data.nextOffset ?? ''}</output>
  {#if live.error}
    <p role="alert" data-failure={JSON.stringify(live.error)}>
      {live.error.code}
      {live.error.message}
    </p>
  {/if}
  <fieldset disabled={!hydrated} aria-label="Live query controls">
    <button onclick={live.connect}>Connect live</button>
    <button onclick={live.reconnect}>Reconnect live</button>
    <button onclick={live.disconnect}>Disconnect live</button>
    <button onclick={() => (query = 'gap')}>Select gap query</button>
    <button onclick={() => (query = 'held')}>Select held query</button>
    <button onclick={() => (scopeKey = 'test-second')}>
      Use second session
    </button>
    <button onclick={inspectLiveFixture}>Inspect live fixture</button>
  </fieldset>
  <a href="/">Back to workflow search</a>
  <output aria-label="Live server starts">
    {diagnostics?.starts.join(', ')}
  </output>
  <output aria-label="Live server closes">
    {diagnostics?.closes.join(', ')}
  </output>
</section>

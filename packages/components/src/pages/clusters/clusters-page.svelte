<script lang="ts">
  // This server and its replication peers. Removing a peer goes through a reviewed plan. Connecting
  // a cluster is not here, because the design draws no form for its address and flags. Which row is
  // this server comes from `server.cluster-info`, and until that answers no row offers an action.
  import {
    Button,
    Callout,
    EmptyState,
    InlineLoading,
    PageHeader,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import Address from '../../components/address.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
  import ReadFailure from './components/read-failure.svelte';
  import RemoveCluster from './components/remove-cluster.svelte';
  import {
    describeThisServer,
    listClusters,
    type Cluster,
  } from './operations.js';
  import { createPagedList } from './resources/paged-list.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const list = createPagedList<Cluster>({
    operationId: listClusters.descriptor.id,
    transport,
    readPage: (current, cursor, signal) =>
      current.execute(listClusters, cursor === undefined ? {} : { cursor }, {
        signal,
      }),
  });
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    untrack(() => void list.load());
    return () => list.dispose();
  });

  const thisServer = createReadOperation({
    operation: describeThisServer,
    transport,
    scope: () => host().scope,
    readInput: () => ({}),
  });
  $effect(() => thisServer.activate());
  const thisClusterId = $derived(thisServer.result?.data.clusterId);

  /** The peer whose removal is open for review, kept as it was when reviewed. */
  let reviewing = $state<
    Pick<Cluster, 'name' | 'connectionEnabled'> | undefined
  >();

  const rows = $derived(
    list.entries.map((cluster) => ({
      id: cluster.id,
      cluster,
      name: cluster.name,
      address: cluster.address,
      role:
        thisClusterId === undefined
          ? undefined
          : cluster.id === thisClusterId
            ? 'This cluster'
            : 'Remote',
    })),
  );

  const stillListed = () =>
    reviewing === undefined
      ? undefined
      : list.entries.some((cluster) => cluster.name === reviewing?.name);
</script>

<PageHeader
  headingLevel={1}
  title="Clusters"
  description="This server and its replication peers."
/>

{#if list.status === 'idle' || (list.status === 'loading' && list.entries.length === 0)}
  <InlineLoading status="active" description="Reading clusters" />
{:else if list.status === 'failed' && list.entries.length === 0 && list.error}
  <ReadFailure
    error={list.error}
    heading="Clusters"
    onretry={() => void list.load()}
  />
{:else}
  {#if list.status === 'failed' && list.error}
    <Callout variant="warning" title="The cluster list stopped partway">
      {list.error.code}. {list.error.message}
      The {list.entries.length === 1 ? 'cluster' : 'clusters'} below
      {list.entries.length === 1 ? 'is' : 'are'} the {list.entries.length}
      read before it stopped, so the list may be incomplete.
    </Callout>
  {/if}
  {#if list.truncated}
    <Callout variant="warning" title="Only the first clusters are shown">
      Temporal kept returning more pages, so this page stopped after
      {list.pagesRead} of them.
    </Callout>
  {/if}
  {#if thisServer.initialError}
    <Callout
      variant="neutral"
      title="Which cluster is this server is not known"
    >
      {thisServer.initialError.code}. {thisServer.initialError.message}
      Until this server answers, no cluster offers an action.
    </Callout>
  {/if}
  {#if rows.length === 0}
    <EmptyState
      headingLevel={2}
      title="No clusters are listed"
      description="Temporal listed no cluster, not even this server, so there is nothing to review."
      kind="first-use"
    />
  {:else}
    <FitTable
      caption="Clusters"
      columns={[
        { key: 'name', label: 'Cluster', rowHeader: true, monospace: true },
        { key: 'role', label: 'Role', custom: true },
        { key: 'address', label: 'Frontend address', custom: true },
        { key: 'connection', label: 'Connection', custom: true },
        { key: 'replication', label: 'Replication', custom: true },
        { key: 'actions', label: 'Actions', custom: true },
      ]}
      {rows}
    >
      {#snippet cell({ row, key, value })}
        {@const cluster = row.cluster as Cluster}
        {#if key === 'role'}
          {#if row.role === undefined}
            <StatusBadge word="Not known" />
          {:else}
            <StatusBadge word={String(row.role)} />
          {/if}
        {:else if key === 'address'}
          <Address value={String(value)} label="Copy address" />
        {:else if key === 'connection'}
          {#if row.role === 'This cluster'}
            <span class="muted">Not applicable</span>
          {:else}
            <StatusBadge
              word={cluster.connectionEnabled ? 'Connected' : 'Disconnected'}
            />
          {/if}
        {:else if key === 'replication'}
          {#if row.role === 'This cluster'}
            <span class="muted">Not applicable</span>
          {:else}
            <StatusBadge
              word={cluster.replicationEnabled
                ? 'Replicating'
                : 'Not replicating'}
            />
          {/if}
        {:else if key === 'actions'}
          {#if row.role === 'This cluster'}
            <span class="muted">This server</span>
          {:else if row.role === undefined}
            <span class="muted">Not known until this server answers</span>
          {:else}
            <Button
              variant="secondary"
              size="sm"
              label={`Review removing ${cluster.name}`}
              onclick={() =>
                (reviewing = {
                  name: cluster.name,
                  connectionEnabled: cluster.connectionEnabled,
                })}
            />
          {/if}
        {/if}
      {/snippet}
    </FitTable>
  {/if}
{/if}

{#if reviewing}
  <RemoveCluster
    cluster={reviewing}
    {stillListed}
    onclose={() => (reviewing = undefined)}
    onapplied={() => list.load()}
  />
{/if}

<style>
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

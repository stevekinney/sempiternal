<script lang="ts">
  import type { Snippet } from 'svelte';
  // This server and its replication peers. Removing a peer goes through a reviewed plan. Connecting
  // a cluster is not here, because the design draws no form for its address and flags. Which row is
  // this server comes from `server.cluster-info`, and until that answers no row offers an action.
  import { Button, Callout, PageHeader } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import Address from '../../components/address.svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import ReviewOpener from '../../components/review-opener.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { withReviewedRow } from '../../lib/reviewed-row.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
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

  /** The row as it was when the review opened, kept under the review once the list drops it. */
  let reviewedSnapshot = $state.raw<(typeof rows)[number]>();
  function openReview(row: Record<string, unknown>) {
    const cluster = row.cluster as Cluster;
    reviewing = {
      name: cluster.name,
      connectionEnabled: cluster.connectionEnabled,
    };
    reviewedSnapshot = row as (typeof rows)[number];
  }
  function closeReview() {
    reviewing = undefined;
    reviewedSnapshot = undefined;
  }
  const shownRows = $derived(withReviewedRow(rows, reviewedSnapshot));
  const loadingList = $derived(
    list.status === 'idle' ||
      (list.status === 'loading' && list.entries.length === 0),
  );
  const gateState = $derived(
    loadingList ? 'loading' : shownRows.length === 0 ? 'empty' : 'loaded',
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

{#if list.status === 'failed' && list.entries.length === 0 && list.error}
  <ReadFailure
    error={list.error}
    heading="Clusters"
    onretry={() => void list.load()}
  />
{:else}
  {#if list.status === 'failed' && list.error}
    <Callout variant="warning" title="The cluster list stopped partway">
      <ErrorMessage message={list.error.message} code={list.error.code}>
        {list.entries.length === 1
          ? 'The cluster below is the only one'
          : `The ${list.entries.length} clusters below are the ones`} read before
        it stopped, so the list may be incomplete.
      </ErrorMessage>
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
      variant="warning"
      title="This server has not said which cluster it is"
    >
      <ErrorMessage
        message={thisServer.initialError.message}
        code={thisServer.initialError.code}
      >
        Until this server answers, no cluster offers an action.
      </ErrorMessage>
    </Callout>
  {/if}
  <StateGate
    state={gateState}
    noun="clusters"
    shape={{
      kind: 'table',
      labels: [
        'Cluster',
        'Role',
        'Address',
        'Connection',
        'Replication',
        'Actions',
      ],
      rows: 3,
      row: [56, 210.1],
    }}
    empty={{
      title: 'No clusters are listed',
      description:
        'Temporal listed no cluster, not even this server, so there is nothing to review.',
      icon: emptyIcon as Snippet,
    }}
  >
    <FitTable
      caption="Clusters"
      columns={[
        {
          key: 'name',
          label: 'Cluster',
          rowHeader: true,
          monospace: true,
          sizing: 'content',
        },
        {
          key: 'role',
          label: 'Role',
          custom: true,
          tablet: 'wide',
          sizing: 'content',
        },
        {
          key: 'address',
          label: 'Address',
          custom: true,
          optional: true,
          sizing: 'fill',
        },
        {
          key: 'connection',
          label: 'Connection',
          custom: true,
          sizing: 'content',
        },
        {
          key: 'replication',
          label: 'Replication',
          custom: true,
          optional: true,
          tablet: 'wide',
          sizing: 'content',
        },
        { key: 'actions', label: 'Actions', custom: true, sizing: 'content' },
      ]}
      rows={shownRows}
      reviewId={reviewing === undefined ? null : (reviewedSnapshot?.id ?? null)}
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
          <StatusBadge
            word={cluster.connectionEnabled ? 'Connected' : 'Disconnected'}
          />
        {:else if key === 'replication'}
          <StatusBadge
            word={cluster.replicationEnabled
              ? 'Replicating'
              : 'Not replicating'}
          />
        {:else if key === 'actions'}
          {#if row.ghost}
            <span class="muted">No longer listed</span>
          {:else if row.role === 'This cluster'}
            <span class="muted">This server</span>
          {:else if row.role !== undefined}
            <ReviewOpener
              label="Review removal"
              ariaLabel={`Review removal of ${cluster.name}`}
              active={reviewing?.name === cluster.name}
              onclick={() => openReview(row)}
            />
          {/if}
        {/if}
      {/snippet}
    </FitTable>
  </StateGate>
{/if}

{@render reviewPanel()}

{#snippet emptyIcon()}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="18" height="6" rx="1" />
    <rect x="3" y="14" width="18" height="6" rx="1" />
  </svg>
{/snippet}

{#snippet reviewPanel()}
  {#if reviewing}
    <RemoveCluster
      cluster={reviewing}
      {stillListed}
      onclose={closeReview}
      onapplied={() => list.load()}
    />
  {/if}
{/snippet}

<style>
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

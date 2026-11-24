<script lang="ts">
  // Where a Nexus call to each endpoint is routed: the endpoint list and, when a link names an
  // endpoint, that endpoint's detail. Deleting goes through a reviewed plan. Creating and updating
  // are not here, because the design draws no form for either.
  import {
    Badge,
    Button,
    Callout,
    EmptyState,
    InlineLoading,
    Link,
    PageHeader,
    Text,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import FitTable from '../../components/fit-table.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
  import DeleteEndpoint from './components/delete-endpoint.svelte';
  import EndpointDetail from './components/endpoint-detail.svelte';
  import EndpointTarget from './components/endpoint-target.svelte';
  import ReadFailure from './components/read-failure.svelte';
  import { describeDescription } from './lib/endpoint-facts.js';
  import {
    describeEndpoint,
    listEndpoints,
    type NexusEndpoint,
  } from './operations.js';
  import { createPagedList } from './resources/paged-list.svelte.js';

  // Absent, or empty, selects the list the design draws; a value opens that endpoint.
  let { endpointId }: { endpointId?: string } = $props();
  const selected = $derived(
    endpointId === undefined || endpointId === '' ? undefined : endpointId,
  );

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const list = createPagedList<NexusEndpoint>({
    operationId: listEndpoints.descriptor.id,
    transport,
    readPage: (current, cursor, signal) =>
      current.execute(listEndpoints, cursor === undefined ? {} : { cursor }, {
        signal,
      }),
  });
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    untrack(() => void list.load());
    return () => list.dispose();
  });

  const detail = createReadOperation({
    operation: describeEndpoint,
    transport,
    scope: () => host().scope,
    readInput: () => ({ endpointId: selected ?? '' }),
    enabled: () => selected !== undefined,
  });
  $effect(() => detail.activate());

  /** The endpoint whose deletion is open for review, kept as it was when reviewed. */
  let reviewing = $state<
    Pick<NexusEndpoint, 'id' | 'name' | 'version'> | undefined
  >();

  const rows = $derived(
    list.entries.map((endpoint) => ({
      id: endpoint.id,
      endpoint,
      name: endpoint.name,
      version: endpoint.version,
      description: describeDescription(endpoint.description),
      href: resolveLink(host().links, 'nexus-endpoints', {
        connectionId: host().scope.connectionId,
        endpointId: endpoint.id,
      }),
    })),
  );

  const stillListed = () =>
    reviewing === undefined
      ? undefined
      : list.entries.some((endpoint) => endpoint.id === reviewing?.id);
</script>

<PageHeader
  headingLevel={1}
  title="Nexus endpoints"
  description="Where a Nexus call to each endpoint is routed."
/>

{#if selected !== undefined}
  {#if detail.result}
    <EndpointDetail endpoint={detail.result.data.endpoint} />
  {:else if detail.initialError}
    <ReadFailure
      error={detail.initialError}
      heading="This endpoint"
      onretry={() => void detail.refresh().catch(() => undefined)}
    />
  {:else}
    <InlineLoading status="active" description="Reading the endpoint" />
  {/if}
{/if}

{#if list.status === 'idle' || (list.status === 'loading' && list.entries.length === 0)}
  <InlineLoading status="active" description="Reading Nexus endpoints" />
{:else if list.status === 'failed' && list.entries.length === 0 && list.error}
  <ReadFailure
    error={list.error}
    heading="Nexus endpoints"
    onretry={() => void list.load()}
  />
{:else}
  {#if list.status === 'failed' && list.error}
    <Callout variant="warning" title="The endpoint list stopped partway">
      {list.error.code}. {list.error.message}
      {list.entries.length === 1
        ? 'The endpoint below is the only one'
        : `The ${list.entries.length} endpoints below are the ones`} read before it
      stopped, so the list may be incomplete.
    </Callout>
  {/if}
  {#if list.truncated}
    <Callout variant="warning" title="Only the first endpoints are shown">
      Temporal kept returning more pages, so this page stopped after
      {list.pagesRead} of them.
    </Callout>
  {/if}
  {#if rows.length === 0}
    <EmptyState
      headingLevel={2}
      title="This server has no Nexus endpoints"
      description="A Nexus call needs an endpoint to route it. None is registered on this connection."
    />
  {:else}
    <FitTable
      caption="Nexus endpoints"
      columns={[
        { key: 'name', label: 'Endpoint', rowHeader: true, custom: true },
        { key: 'kind', label: 'Handled by', custom: true },
        { key: 'target', label: 'Routes to', custom: true },
        { key: 'version', label: 'Version', custom: true },
        { key: 'actions', label: 'Actions', custom: true },
      ]}
      {rows}
      {...selected === undefined ? {} : { linkedId: selected }}
    >
      {#snippet cell({ row, key, value })}
        {@const endpoint = row.endpoint as NexusEndpoint}
        {@const description = row.description as ReturnType<
          typeof describeDescription
        >}
        {#if key === 'name'}
          <span class="stack">
            {#if row.href}<Link href={String(row.href)}>
                <code class="name">{endpoint.name}</code>
              </Link>{:else}<code class="name">{endpoint.name}</code>{/if}
            {#if description.state === 'text'}<Text variant="caption" as="span">
                {description.text}
              </Text>{/if}
          </span>
        {:else if key === 'kind'}
          {#if endpoint.target.type === 'worker'}
            <Badge size="sm" variant="info">A worker</Badge>
          {:else if endpoint.target.type === 'external'}
            <Badge size="sm" variant="accent">An external service</Badge>
          {:else}
            <Badge size="sm" variant="neutral">Not known</Badge>
          {/if}
        {:else if key === 'target'}
          <span class="raised">
            <EndpointTarget target={endpoint.target} />
          </span>
        {:else if key === 'version'}
          <Badge size="sm" monospace>v{String(value)}</Badge>
        {:else if key === 'actions'}
          <span class="action">
            <Button
              variant="secondary"
              size="sm"
              label="Review deleting"
              aria-label={`Review deleting ${endpoint.name}`}
              onclick={() =>
                (reviewing = {
                  id: endpoint.id,
                  name: endpoint.name,
                  version: endpoint.version,
                })}
            />
          </span>
        {/if}
      {/snippet}
    </FitTable>
  {/if}
{/if}

{#if reviewing}
  <DeleteEndpoint
    endpoint={reviewing}
    {stillListed}
    onclose={() => (reviewing = undefined)}
    onapplied={() => list.load()}
  />
{/if}

<style>
  .stack {
    display: grid;
    gap: var(--cinder-space-1);
  }
  /* A linked name stretches over its whole row when the table stacks, so the controls and links in
     the other cells sit above it: the button, and the namespace and task queue the target links to. */
  .action,
  .raised {
    position: relative;
    z-index: 1;
    display: block;
  }
  .name {
    font-family: var(--cinder-font-mono);
    font-weight: 600;
  }
</style>

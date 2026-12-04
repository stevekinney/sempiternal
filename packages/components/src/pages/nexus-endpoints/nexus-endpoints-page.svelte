<script lang="ts">
  import type { Snippet } from 'svelte';
  // Where a Nexus call to each endpoint is routed: the endpoint list and, when a link names an
  // endpoint, that endpoint's detail. Deleting goes through a reviewed plan. Creating and updating
  // are not here, because the design draws no form for either.
  import {
    Badge,
    Button,
    Callout,
    Link,
    PageHeader,
    Text,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import ReviewOpener from '../../components/review-opener.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { withReviewedRow } from '../../lib/reviewed-row.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
  import DeleteEndpoint from './components/delete-endpoint.svelte';
  import EndpointDetail from './components/endpoint-detail.svelte';
  import EndpointTarget from './components/endpoint-target.svelte';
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

  /** The row as it was when the review opened, kept under the review once the list drops it. */
  let reviewedSnapshot = $state.raw<(typeof rows)[number]>();
  function openReview(row: Record<string, unknown>) {
    const endpoint = row.endpoint as NexusEndpoint;
    reviewing = {
      id: endpoint.id,
      name: endpoint.name,
      version: endpoint.version,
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
    <StateGate
      state="loading"
      noun="the endpoint"
      shape={{
        kind: 'blocks',
        blocks: [{ height: [208, 288], lines: 4, as: 'card' }],
      }}
    />
  {/if}
{/if}

{#if list.status === 'failed' && list.entries.length === 0 && list.error}
  <ReadFailure
    error={list.error}
    heading="Nexus endpoints"
    onretry={() => void list.load()}
  />
{:else}
  {#if list.status === 'failed' && list.error}
    <Callout variant="warning" title="The endpoint list stopped partway">
      <ErrorMessage message={list.error.message} code={list.error.code}>
        {list.entries.length === 1
          ? 'The endpoint below is the only one'
          : `The ${list.entries.length} endpoints below are the ones`} read before
        it stopped, so the list may be incomplete.
      </ErrorMessage>
    </Callout>
  {/if}
  {#if list.truncated}
    <Callout variant="warning" title="Only the first endpoints are shown">
      Temporal kept returning more pages, so this page stopped after
      {list.pagesRead} of them.
    </Callout>
  {/if}
  <!-- One empty state at a time: when the endpoint asked for could not be read, its error is the
       page's message, and an empty list under it would be a second one. -->
  {#if !(gateState === 'empty' && selected !== undefined && detail.initialError)}
    <StateGate
      state={gateState}
      noun="Nexus endpoints"
      shape={{
        kind: 'table',
        labels: ['Endpoint', 'Handled by', 'Routes to', 'Version', 'Actions'],
        rows: 3,
        // On a touch screen the namespace and task queue links of the first card take room: 241px.
        row: [69, 212.1, 261.1],
      }}
      empty={{
        title: 'This server has no Nexus endpoints',
        description:
          'A Nexus call needs an endpoint to route it. None is registered on this connection.',
        icon: emptyIcon as Snippet,
      }}
    >
      <FitTable
        caption="Nexus endpoints"
        columns={[
          {
            key: 'name',
            label: 'Endpoint',
            rowHeader: true,
            identifier: true,
            custom: true,
            sizing: 'fill',
          },
          {
            key: 'kind',
            label: 'Handled by',
            custom: true,
            sizing: 'content',
            optional: true,
            tablet: true,
          },
          { key: 'target', label: 'Routes to', custom: true, sizing: 'fill' },
          {
            key: 'version',
            label: 'Version',
            custom: true,
            sizing: 'content',
            optional: true,
            tablet: 'wide',
          },
          { key: 'actions', label: 'Actions', custom: true, sizing: 'content' },
        ]}
        rows={shownRows}
        reviewId={reviewing?.id ?? null}
        scrollToLinked={false}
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
              {#if description.state === 'text'}<Text
                  variant="caption"
                  as="span"
                >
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
            {#if row.ghost}
              <span class="muted">No longer listed</span>
            {:else}
              <span class="action">
                <ReviewOpener
                  label="Review delete"
                  ariaLabel={`Review delete of ${endpoint.name}`}
                  active={reviewing?.id === endpoint.id}
                  onclick={() => openReview(row)}
                />
              </span>
            {/if}
          {/if}
        {/snippet}
      </FitTable>
    </StateGate>
  {/if}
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
    <circle cx="6" cy="12" r="2" />
    <circle cx="18" cy="6" r="2" />
    <circle cx="18" cy="18" r="2" />
    <path d="M8 12h4l4-6M12 12l4 6" />
  </svg>
{/snippet}

{#snippet reviewPanel()}
  {#if reviewing}
    <DeleteEndpoint
      endpoint={reviewing}
      {stillListed}
      onclose={closeReview}
      onapplied={() => list.load()}
    />
  {/if}
{/snippet}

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
  .muted {
    color: var(--cinder-text-muted);
  }
  .name {
    font-family: var(--cinder-font-mono);
  }
</style>

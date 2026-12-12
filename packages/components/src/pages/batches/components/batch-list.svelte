<script lang="ts">
  // The batches of a namespace, newest first, each linking to its own page. The listing names a job
  // and its state; how far it has got and what it does come from `batch.describe` for each job, so
  // a row says what it is reading until that answers and never moves when it does.
  import {
    Badge,
    Callout,
    Link,
    Meter,
    PageHeader,
    Skeleton,
    Text,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import { capabilityCopy, capabilityKind } from '../../../lib/capability.js';
  import { decodeBatchSelection } from '../../../lib/batch-selection.js';
  import { createCapabilityResource } from '../../../resources/capability-resource.svelte.js';
  import { scopeKeyOf } from '../../../resources/scope-key.js';
  import {
    describedBatch,
    handledCount,
    handledText,
    stateWord,
    verdictOf,
    utcStamp,
  } from '../lib/batch-facts.js';
  import { startRequest } from '../lib/batch-requests.js';
  import { isStopping, stoppingKey } from '../lib/stopping.svelte.js';
  import { listBatches, type BatchSummary } from '../operations.js';
  import { createDescribedBatches } from '../resources/described-batches.svelte.js';
  import { createPagedList } from '../resources/paged-list.svelte.js';
  import StartForm from './start-form.svelte';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace);
  const connectionId = $derived(host().scope.connectionId);

  const list = createPagedList<BatchSummary>({
    operationId: listBatches.descriptor.id,
    transport,
    readPage: (current, cursor, signal) =>
      current.execute(
        listBatches,
        {
          namespace: host().scope.namespace ?? '',
          ...(cursor === undefined ? {} : { cursor }),
        },
        { signal },
      ),
  });
  const described = createDescribedBatches();
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    if (namespace === undefined) return;
    untrack(() => void list.load());
    return () => {
      list.dispose();
      described.dispose();
    };
  });
  // Each job is described once the listing names it, and again whenever the listing is read again.
  $effect(() => {
    const ids = list.entries.map((entry) => entry.jobId);
    if (namespace === undefined || ids.length === 0) return;
    untrack(
      () =>
        void described.read({
          transport: transport(),
          namespace,
          jobIds: ids,
        }),
    );
  });

  // What `connection.capabilities` reports for starting a batch. A host that requires a plan says
  // nothing: every start on this page already goes through one.
  const capabilities = createCapabilityResource({
    transport,
    scope: () => host().scope,
    calls: () =>
      namespace === undefined
        ? []
        : [
            startRequest({
              namespace,
              jobId: 'capability-check',
              reason: 'Checking what this host allows',
              query: "ExecutionStatus = 'Running'",
              action: 'terminate',
            }),
          ].map((request) => ({
            operation: request.operation,
            input: request.input,
          })),
  });
  $effect(() => capabilities.resource.activate());
  const capability = $derived(
    capabilities.resource.result?.data.checks[0] === undefined
      ? undefined
      : capabilityKind(capabilities.resource.result.data.checks[0]),
  );
  const held = $derived(
    capability !== undefined &&
      capabilityCopy[capability].blocks &&
      capability !== 'plan-required',
  );

  const selection = $derived(decodeBatchSelection(host().search));
  // svelte-ignore state_referenced_locally
  let starting = $state(
    decodeBatchSelection(host().search).length > 0 ||
      host().search.get('from') === 'executions',
  );

  const rows = $derived(
    list.entries.map((entry) => {
      const reading = described.get(entry.jobId);
      const key = stoppingKey(connectionId, namespace ?? '', entry.jobId);
      const base = stateWord(entry.state);
      return {
        id: entry.jobId,
        jobId: entry.jobId,
        href:
          namespace === undefined
            ? undefined
            : resolveLink(host().links, 'batches', {
                connectionId,
                namespace,
                jobId: entry.jobId,
              }),
        state: base === 'Running' && isStopping(key) ? 'Stopping' : base,
        startedAt: utcStamp(entry.startedAt),
        reading,
        facts:
          reading?.status === 'ready'
            ? describedBatch(reading.description, entry)
            : undefined,
      };
    }),
  );
  const loadingList = $derived(
    list.status === 'idle' ||
      (list.status === 'loading' && list.entries.length === 0),
  );
  const gateState = $derived(
    loadingList ? 'loading' : rows.length === 0 ? 'empty' : 'loaded',
  );
</script>

<PageHeader
  headingLevel={1}
  title="Batches"
  description="Bulk changes to many runs, newest first. Times are UTC."
>
  {#snippet actions()}
    {#if gateState !== 'empty'}
      <ReviewOpener
        variant="primary"
        size="md"
        label="Start a batch"
        activeLabel="Starting a batch"
        active={starting}
        disabled={held}
        onclick={() => (starting = true)}
      />
    {/if}
  {/snippet}
</PageHeader>

{#if held && capability !== undefined}
  <CapabilityReason
    kind={capability}
    operation="batch.start"
    viaPlan
    appliesTo={['Start a batch', 'Stop']}
  />
{/if}

{#if starting && namespace !== undefined}
  <StartForm
    {namespace}
    {selection}
    oncancel={() => (starting = false)}
    onstarted={() => {
      starting = false;
      void list.load();
    }}
  />
{/if}

{#snippet progress(row: (typeof rows)[number])}
  {#if row.facts !== undefined}
    {@const verdict = verdictOf(row.state, row.facts.progress.failed)}
    <span class="progress">
      <Meter
        value={row.facts.progress.total === 0
          ? 0
          : (handledCount(row.facts.progress) / row.facts.progress.total) * 100}
        {verdict}
        ariaLabel={`${row.jobId} progress`}
      />
      <span class="counts">
        <Text variant="caption" as="span">
          {handledText(row.facts.progress)} handled
        </Text>
        {#if row.facts.progress.failed > 0 && verdict === undefined}
          <Badge size="sm" variant="danger">
            {row.facts.progress.failed} failed
          </Badge>
        {/if}
      </span>
    </span>
  {:else if row.reading?.status === 'failed'}
    <span class="muted">Progress not read</span>
  {:else}
    <span class="progress" aria-hidden="true">
      <Skeleton height="0.5rem" width="100%" />
      <Skeleton height="1rem" width="8rem" />
    </span>
  {/if}
{/snippet}

{#if list.status === 'failed' && list.entries.length === 0 && list.error}
  <ReadFailure
    error={list.error}
    heading="Batches"
    onretry={() => void list.load()}
  />
{:else}
  {#if list.status === 'failed' && list.error}
    <Callout variant="warning" title="The batch list stopped partway">
      <ErrorMessage message={list.error.message} code={list.error.code}>
        The batches below are the ones read before it stopped, so the list may
        be incomplete.
      </ErrorMessage>
    </Callout>
  {/if}
  {#if list.truncated}
    <Callout variant="warning" title="Only the first batches are shown">
      Temporal kept returning more pages, so this page stopped after
      {list.pagesRead} of them.
    </Callout>
  {/if}
  <StateGate
    state={gateState}
    noun="batches"
    shape={{
      kind: 'table',
      labels: ['Batch', 'State', 'Progress', 'Started'],
      sizings: ['fill', 'content', 'fill', 'content'],
      contentWidths: [243, 69, 194, 84],
      // A stacked row's first cell holds the id and the operation under it, and the progress cell its meter.
      cellHeights: [64, undefined, 30, undefined],
      rows: 2,
      row: [64, 181.5],
      // Measured from the loaded table every 2px of column from 640px to 1010px (the widest the
      // column gets). The batch and its progress share what the other two columns leave, in the
      // proportion of their content, so both widen in a straight line; progress takes the rest.
      fit: {
        columns: [
          [
            [640, 241.52],
            [1010, 446.88],
          ],
          [[640, 92.53]],
          undefined,
          [[640, 112.31]],
        ],
        rows: [[[640, 58.06]], [[640, 69.5]]],
      },
    }}
    empty={{
      title: 'No batches yet',
      description:
        'A bulk change to many runs is listed here while it runs and after it finishes.',
      icon: emptyIcon as Snippet,
      actions: [{ label: 'Start a batch', onclick: () => (starting = true) }],
    }}
  >
    <FitTable
      caption="Batches"
      columns={[
        {
          key: 'jobId',
          label: 'Batch',
          rowHeader: true,
          identifier: true,
          custom: true,
          sizing: 'fill',
        },
        { key: 'state', label: 'State', custom: true, sizing: 'content' },
        { key: 'progress', label: 'Progress', custom: true, sizing: 'fill' },
        { key: 'startedAt', label: 'Started', custom: true, sizing: 'content' },
      ]}
      rows={rows as unknown as Record<string, unknown>[]}
    >
      {#snippet cell({ row, key })}
        {@const item = row as unknown as (typeof rows)[number]}
        {#if key === 'jobId'}
          <span class="stack">
            {#if item.href}<Link href={item.href}>
                <code class="id">{item.jobId}</code>
              </Link>{:else}<code class="id">{item.jobId}</code>{/if}
            {#if item.facts?.operation}<span class="muted">
                {item.facts.operation}
              </span>{/if}
          </span>
        {:else if key === 'state'}
          <StatusBadge word={item.state} />
        {:else if key === 'progress'}
          {@render progress(item)}
        {:else if key === 'startedAt'}
          {#if item.startedAt}{item.startedAt}{:else}<span class="muted">
              Not reported
            </span>{/if}
        {/if}
      {/snippet}
    </FitTable>
  </StateGate>
{/if}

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
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
{/snippet}

<style>
  .id {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  .stack {
    display: grid;
    gap: var(--cinder-space-1);
    justify-items: start;
  }
  .progress {
    display: grid;
    gap: var(--cinder-space-1);
    min-inline-size: 8rem;
  }
  /* Stacked, a row's cell is as wide as its content, so a meter's track would be as long as its
     longest word and one row's bar could not be compared with the next. Every track gets the same
     length while the table stacks, and no more than the row. */
  @container cinder-table not (min-width: 40rem) {
    .progress {
      inline-size: 14rem;
      max-inline-size: 100%;
    }
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
</style>

<script lang="ts">
  // The worker deployments of a namespace: which version is current, which is ramping and how much
  // of the traffic it takes, and which are draining with the runs still pinned to them. The list
  // reads `deployment.list`, then `deployment.describe` for each deployment, because which versions
  // are draining is in the description only. Creating a deployment is not here: the design draws no
  // control for it.
  import { Badge, Callout, Link, PageHeader } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
  import { countOf, pinnedQuery } from '../deployments/lib/deployment-facts.js';
  import {
    createQueryCounts,
    type CountQuery,
  } from '../deployments/resources/query-counts.svelte.js';
  import type { DeploymentRow } from './lib/deployment-rows.js';
  import { createDeploymentInventory } from './resources/deployment-inventory.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace);

  const inventory = createDeploymentInventory({
    transport,
    namespace: () => host().scope.namespace,
  });
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    if (namespace === undefined) return;
    untrack(() => void inventory.load());
    return () => inventory.dispose();
  });

  // What is pinned to each draining build, from Visibility.
  const queries = $derived.by<CountQuery[]>(() =>
    inventory.rows.flatMap((row) =>
      row.draining.map((build) => ({
        key: `${row.name}:${build}`,
        query: pinnedQuery(row.name, build, 'Running'),
      })),
    ),
  );
  const queryCounts = createQueryCounts({
    transport,
    namespace: () => namespace,
    queries: () => queries,
  });
  const queryKey = $derived(queries.map(({ key }) => key).join('|'));
  $effect(() => {
    void queryKey;
    if (inventory.status !== 'ready') return;
    untrack(() => void queryCounts.load());
    return () => queryCounts.dispose();
  });

  const link = (
    id: 'deployments' | 'executions' | 'task-queue',
    parameters: object,
  ) =>
    resolveLink(host().links, id, {
      connectionId: host().scope.connectionId,
      namespace: namespace ?? '',
      ...parameters,
    } as never);
  const executionsHref = (query: string) => {
    const base = link('executions', {});
    return base === undefined
      ? undefined
      : `${base}?query=${encodeURIComponent(query)}`;
  };
  const buildLink = (name: string, build: string | undefined) =>
    build === undefined
      ? undefined
      : link('deployments', { deploymentName: name, buildId: build });

  const rows = $derived(
    inventory.rows.map((row) => ({
      ...row,
      nameHref: buildLink(row.name, row.linkBuild),
      rampHref: buildLink(row.name, row.ramping?.build),
    })),
  );
  const loadingList = $derived(
    inventory.status === 'idle' || inventory.status === 'loading',
  );
  const gateState = $derived(
    loadingList ? 'loading' : rows.length === 0 ? 'empty' : 'loaded',
  );
  const noVersioning = $derived(
    inventory.error?.code === 'UNSUPPORTED' ||
      inventory.error?.code === 'DISABLED',
  );
  const pinnedText = (name: string, build: string) => {
    const count = queryCounts.counts[`${name}:${build}`];
    return count === undefined || count.state === 'loading'
      ? 'Counting pinned runs'
      : countOf(count) === undefined
        ? 'Pinned runs not reported'
        : `${countOf(count)} runs pinned`;
  };
</script>

<PageHeader
  headingLevel={1}
  title="Deployments"
  description="Worker deployments in this namespace."
/>

{#if inventory.status === 'failed' && inventory.error}
  {#if noVersioning}
    <div data-worker-versioning="absent">
      <Callout variant="neutral" title="This server has no Worker Versioning">
        <ErrorMessage
          message="Temporal lists worker deployments only when Worker Versioning is on, and this server does not offer it."
          code={inventory.error.code}
        >
          Workers still poll their task queues. Open a task queue to see who
          polls it.
        </ErrorMessage>
      </Callout>
    </div>
  {:else}
    <ReadFailure
      error={inventory.error}
      heading="The deployments"
      onretry={() => void inventory.load()}
    />
  {/if}
{:else}
  {#if inventory.truncated}
    <Callout variant="warning" title="Only the first deployments are shown">
      The server lists more deployments than this page reads, so the first
      {rows.length} are here.
    </Callout>
  {/if}
  <StateGate
    state={gateState}
    noun="deployments"
    shape={{
      kind: 'table',
      labels: ['Deployment', 'Current version', 'Ramping', 'Draining'],
      rows: 2,
      row: [37, 163],
    }}
    empty={{
      title: 'No deployments yet',
      description:
        'A deployment appears once a worker starts with a deployment name and build ID.',
      icon: emptyIcon as Snippet,
    }}
  >
    <FitTable
      caption="Worker deployments"
      columns={[
        {
          key: 'name',
          label: 'Deployment',
          rowHeader: true,
          monospace: true,
          sizing: 'fill',
        },
        {
          key: 'current',
          label: 'Current version',
          custom: true,
          sizing: 'content',
        },
        { key: 'ramping', label: 'Ramping', custom: true, sizing: 'content' },
        { key: 'draining', label: 'Draining', custom: true, sizing: 'content' },
      ]}
      {rows}
    >
      {#snippet cell({ row, key })}
        {@const deployment = row as unknown as DeploymentRow & {
          rampHref: string | undefined;
        }}
        {#if key === 'current'}
          {#if deployment.currentIsBuild}<Badge size="sm" monospace>
              {deployment.current}
            </Badge>{:else}<span class="muted">{deployment.current}</span>{/if}
        {:else if key === 'ramping'}
          {#if deployment.ramping}
            {#snippet ramp()}<span>
                <code>{deployment.ramping?.build}</code> at {deployment.ramping
                  ?.percentage}%
              </span>{/snippet}
            {#if deployment.rampHref}<Link href={deployment.rampHref}>
                {@render ramp()}
              </Link>{:else}{@render ramp()}{/if}
          {:else}<span class="muted">None</span>{/if}
        {:else if deployment.unread !== undefined}
          <span class="muted">Not reported</span>
        {:else if deployment.draining.length > 0}
          <span class="pins">
            {#each deployment.draining as build (build)}
              {@const href = executionsHref(
                pinnedQuery(deployment.name, build, 'Running'),
              )}
              <span class="pin">
                {#if href}<Link class="pinned" {href}>
                    {pinnedText(deployment.name, build)}
                  </Link>{:else}{pinnedText(deployment.name, build)}{/if}
                {#if deployment.draining.length > 1}<span class="muted">
                    on <code>{build}</code>
                  </span>{/if}
              </span>
            {/each}
          </span>
        {:else}<span class="muted">None</span>{/if}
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
    <rect x="4" y="5" width="16" height="6" rx="1" />
    <rect x="4" y="13" width="16" height="6" rx="1" />
  </svg>
{/snippet}

<style>
  .muted {
    color: var(--cinder-text-muted);
  }
  .pins {
    display: grid;
    gap: var(--cinder-space-1);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  @media (pointer: coarse) {
    :global(a.pinned) {
      display: inline-flex;
      align-items: center;
      min-block-size: 44px;
    }
  }
</style>

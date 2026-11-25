<script lang="ts">
  // What needs you in one namespace. Each of the five rows is computed from its own reads, so a
  // source that fails or has not answered leaves the others standing and is named, never counted
  // as zero. The calm state appears only when every source answered and found nothing. The views
  // behind the rows come from saved views when the host has a views directory; without one each
  // row links to the plain query.
  import {
    Button,
    Callout,
    EmptyState,
    GroupedList,
    GroupedListItem,
    Link,
    PageHeader,
    Section,
    Spotlight,
    StatusDot,
    Text,
    Toggle,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import StatusText from '../../components/status-text.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import EnrichmentTable from './components/enrichment-table.svelte';
  import {
    attentionHeadline,
    attentionRows,
    recentFailuresView,
    type AttentionRow,
    type AttentionTarget,
  } from './lib/attention-model.js';
  import { windowText } from './lib/time-text.js';
  import {
    createFailedRuns,
    createFailingSchedules,
    createNamespaceDescription,
    createRampingDeployments,
    createRunningBatches,
    createStuckQueues,
  } from './resources/attention-sources.svelte.js';
  import {
    createEnrichedView,
    createViewListing,
    createViewsConfigured,
  } from './resources/attention-views.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace ?? '');
  const connectionId = $derived(host().scope.connectionId);
  const options = { transport, scope };

  const sources = {
    'Failed runs': createFailedRuns(options),
    'Task queues': createStuckQueues(options),
    Schedules: createFailingSchedules(options),
    Deployments: createRampingDeployments(options),
    Batches: createRunningBatches(options),
  };
  const description = createNamespaceDescription(options);
  const viewsConfigured = createViewsConfigured(options);
  const configured = $derived(viewsConfigured.result?.data);
  const views = createViewListing({
    ...options,
    enabled: () => configured === true,
  });
  let enrich = $state(false);
  const enriched = createEnrichedView({
    ...options,
    enabled: () => configured === true && enrich,
    view: recentFailuresView,
  });

  const everySource = [
    ...Object.values(sources),
    description,
    viewsConfigured,
    views,
    enriched,
  ];
  $effect(() => {
    const stops = everySource.map((source) => source.activate());
    return () => stops.forEach((stop) => stop());
  });

  // The clock only ages the words on each row. It never feeds a read, so a tick cannot restart one.
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 15_000);
    return () => clearInterval(timer);
  });

  // A row's age is measured from the newest answer, never from a clock that was read before it, so
  // a time inside a response can never read as being in the future.
  const asOf = $derived(
    Math.max(
      now,
      ...Object.values(sources).map((source) => source.result?.receivedAt ?? 0),
    ),
  );

  const rows = $derived(
    attentionRows({
      ...(sources['Failed runs'].result === undefined
        ? {}
        : {
            failedRuns: sources['Failed runs'].result.data,
            failedRunsReadAt: sources['Failed runs'].result.data.readAt,
          }),
      ...(sources['Task queues'].result === undefined
        ? {}
        : { queues: sources['Task queues'].result.data.findings }),
      ...(sources.Schedules.result === undefined
        ? {}
        : { schedules: sources.Schedules.result.data }),
      ...(sources.Deployments.result === undefined
        ? {}
        : { deployments: sources.Deployments.result.data }),
      ...(sources.Batches.result === undefined
        ? {}
        : { batches: sources.Batches.result.data }),
      now: asOf,
    }),
  );
  const answered = $derived(
    Object.values(sources).every((source) => source.result !== undefined),
  );
  const failedSources = $derived(
    Object.entries(sources).flatMap(([name, source]) =>
      source.result === undefined && source.initialError !== undefined
        ? [{ name, code: source.initialError.code }]
        : [],
    ),
  );
  const unreadQueues = $derived(
    sources['Task queues'].result?.data.unread ?? 0,
  );
  const calm = $derived(answered && rows.length === 0 && unreadQueues === 0);
  const reading = $derived(
    !answered && failedSources.length === 0 && rows.length === 0,
  );
  const readAgain = () =>
    Object.values(sources).forEach((source) => {
      if (source.initialError !== undefined)
        void source.refresh().catch(() => undefined);
    });

  const executionsHref = $derived(
    resolveLink(host().links, 'executions', { connectionId, namespace }),
  );
  const withSearch = (path: string | undefined, name: string, value: string) =>
    path === undefined
      ? undefined
      : `${path}?${name}=${encodeURIComponent(value)}`;
  const viewHref = (name: string) => withSearch(executionsHref, 'view', name);

  function hrefOf(target: AttentionTarget): string | undefined {
    const base = { connectionId, namespace };
    switch (target.page) {
      case 'executions':
        return configured === true
          ? viewHref(target.view)
          : withSearch(executionsHref, 'query', target.query);
      case 'task-queue':
        return resolveLink(host().links, 'task-queue', {
          ...base,
          taskQueue: target.taskQueue,
          taskType: target.taskType,
        });
      case 'schedules':
        return resolveLink(host().links, 'schedules', {
          ...base,
          ...(target.scheduleId === undefined
            ? {}
            : { scheduleId: target.scheduleId }),
        });
      case 'deployments':
        return resolveLink(host().links, 'deployments', {
          ...base,
          ...(target.deploymentName === undefined
            ? {}
            : { deploymentName: target.deploymentName }),
        });
      case 'batches':
        return resolveLink(host().links, 'batches', {
          ...base,
          ...(target.jobId === undefined ? {} : { jobId: target.jobId }),
        });
    }
  }

  const projectStatusHref = $derived(
    resolveLink(host().links, 'project-status', { connectionId, namespace }),
  );
  const namespaceDescription = $derived(description.result?.data ?? '');
  const viewRows = $derived(views.result?.data ?? []);
  const failedRow = $derived(
    rows.find((row: AttentionRow) => row.kind === 'failed-runs'),
  );
</script>

<PageHeader
  headingLevel={1}
  title={namespace}
  description={namespaceDescription === '' ? undefined : namespaceDescription}
>
  {#snippet actions()}
    {#if projectStatusHref !== undefined}
      <Link href={projectStatusHref}>Project status</Link>
    {/if}
  {/snippet}
</PageHeader>

{#if failedSources.length > 0}
  <Callout variant="warning" title="Some counts could not be read">
    {failedSources.map((item) => `${item.name} (${item.code})`).join(', ')}. The
    rows below come from the reads that answered, and a row that could not be
    read is not counted as zero.
    {#snippet action()}
      <Button
        variant="secondary"
        size="sm"
        label="Read again"
        onclick={readAgain}
      />
    {/snippet}
  </Callout>
{/if}
{#if unreadQueues > 0}
  <Text variant="caption" as="p">
    {unreadQueues} Task {unreadQueues === 1 ? 'Queue' : 'Queues'} could not be read,
    so
    {unreadQueues === 1 ? 'it is' : 'they are'} not counted.
  </Text>
{/if}

{#if calm}
  <EmptyState
    headingLevel={2}
    title={`Nothing needs you in ${namespace}`}
    description="No failed runs in the last day, no stuck task queues, and no rollouts or batches waiting on you."
    kind="done"
  >
    {#snippet action()}
      {#if executionsHref !== undefined}<Link href={executionsHref}>
          See every execution
        </Link>{/if}
    {/snippet}
  </EmptyState>
{:else if reading}
  <Text variant="caption" as="p" role="status">Reading what needs you.</Text>
{:else if rows.length > 0}
  <Spotlight
    value={attentionHeadline(rows)}
    status="warning"
    statusLabel="Attention"
  >
    {#snippet caveat()}Counts come from Visibility, which can lag the server by
      a few seconds{/snippet}
  </Spotlight>

  <GroupedList header="Needs you">
    {#each rows as row (row.kind)}
      <GroupedListItem href={hrefOf(row.target)} titleLines={2}>
        {#snippet title()}<StatusText segments={row.title} />{/snippet}
        {#snippet subtitle()}
          <StatusDot
            status={row.tone}
            label={row.toneLabel}
            labelVisible
            size="sm"
          />
        {/snippet}
        {#snippet trailing()}{row.trailing}{/snippet}
      </GroupedListItem>
    {/each}
  </GroupedList>
{/if}

{#if rows.length > 0 || calm}
  <Section
    title="Views behind these"
    level={2}
    description="Each is a saved Visibility query. Open one to run it in Executions."
  >
    {#if configured === true}
      {#if views.initialError}
        <Callout variant="warning" title="Views could not be read">
          {views.initialError.code}. {views.initialError.message}
        </Callout>
      {:else}
        <GroupedList>
          {#each viewRows as view (view.name)}
            <GroupedListItem href={viewHref(view.name)} titleLines={2}>
              {#snippet title()}<code>{view.name}</code>{/snippet}
              {#snippet subtitle()}{view.builtIn
                  ? 'Built in, read-only'
                  : 'Saved here'}, {windowText(
                  view.sinceSeconds,
                )}{#if view.name === recentFailuresView && failedRow !== undefined},
                  the first row above{:else if view.name === 'task-issues'},
                  open runs the server reports a task problem for{/if}{/snippet}
            </GroupedListItem>
          {/each}
        </GroupedList>
        {#if viewRows.some((view) => view.name === recentFailuresView)}
          <div class="enrich">
            <Toggle
              id="view-enrichment"
              label="Look closer at the runs behind recent-failures"
              bind:checked={enrich}
            />
            {#if enrich}
              {#if enriched.initialError}
                <Callout variant="warning" title="The view could not be run">
                  {enriched.initialError.code}. {enriched.initialError.message}
                </Callout>
              {:else if enriched.result === undefined}
                <Text variant="caption" as="p" role="status">
                  Running the view with details.
                </Text>
              {:else}
                <EnrichmentTable
                  view={recentFailuresView}
                  rows={enriched.result.data.rows}
                  pageSize={enriched.result.data.pageSize}
                  runHref={(row) =>
                    resolveLink(host().links, 'run-now', {
                      connectionId,
                      namespace,
                      workflowId: row.workflowId,
                      runId: row.runId,
                    })}
                />
              {/if}
            {:else}
              <Text variant="caption" as="p">
                Running the view with details also describes the first 20 rows
                of its page, each as its own exact-Run read.
              </Text>
            {/if}
          </div>
        {/if}
      {/if}
    {:else if configured === false}
      <Callout variant="neutral" title="Saved views are not configured here">
        Start the CLI and MCP with <code>--views-directory PATH</code> to list, save
        and run views. Until then, each row above links to the plain query behind
        it.
      </Callout>
    {:else if viewsConfigured.initialError}
      <Callout variant="warning" title="Saved views could not be checked">
        {viewsConfigured.initialError.code}. {viewsConfigured.initialError
          .message}
      </Callout>
    {:else}
      <Text variant="caption" as="p" role="status">
        Checking for saved views.
      </Text>
    {/if}
  </Section>
{/if}

<style>
  .enrich {
    display: grid;
    gap: var(--cinder-space-3);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

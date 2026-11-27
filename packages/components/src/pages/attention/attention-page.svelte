<script lang="ts">
  // What needs you in one namespace. Each of the five rows is computed from its own reads, so a
  // source that fails or has not answered leaves the others standing and is named, never counted
  // as zero. The calm state appears only when every source answered and found nothing. The views
  // behind the rows come from saved views when the host has a views directory; without one each
  // row links to the plain query.
  import {
    Button,
    Callout,
    GroupedList,
    GroupedListItem,
    PageHeader,
    Section,
    Spotlight,
    StatusDot,
    Toggle,
  } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import Footnote from '../../components/footnote.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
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
        ? [
            {
              name,
              code: source.initialError.code,
              message: source.initialError.message,
            },
          ]
        : [],
    ),
  );
  const unreadQueues = $derived(
    sources['Task queues'].result?.data.unread ?? 0,
  );
  const calm = $derived(answered && rows.length === 0 && unreadQueues === 0);
  // The rows appear together, once every source has answered or failed, so a count arriving late
  // never moves the rows that are already on screen. The namespace's description is one of them: it
  // sits above the rows, so it must be settled before they are drawn or it would push them down.
  const settled = $derived(
    [...Object.values(sources), description].every(
      (source) =>
        source.result !== undefined || source.initialError !== undefined,
    ),
  );
  const gateState = $derived(
    !settled ? 'loading' : calm ? 'empty' : ('loaded' as const),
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
          deploymentName: target.deploymentName ?? '',
          buildId: target.buildId ?? '',
        });
      case 'deployment-list':
        return resolveLink(host().links, 'deployment-list', base);
      case 'batches':
        return resolveLink(host().links, 'batches', {
          ...base,
          ...(target.jobId === undefined ? {} : { jobId: target.jobId }),
        });
    }
  }

  // A view's line is whole sentences: its window, then what it holds or where it is used. A saved
  // view says it is saved here first; a built-in one is said to be read-only once, by the section.
  const capitalised = (text: string) =>
    `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  const viewSentence = (view: {
    name: string;
    builtIn: boolean;
    sinceSeconds?: number | undefined;
  }) => {
    const window = `${capitalised(windowText(view.sinceSeconds))}.`;
    const detail =
      view.name === recentFailuresView && failedRow !== undefined
        ? ' The first row above.'
        : view.name === 'task-issues'
          ? ' Open runs with a task problem the server reports.'
          : '';
    return `${view.builtIn ? '' : 'Saved here. '}${window}${detail}`;
  };

  const projectStatusHref = $derived(
    resolveLink(host().links, 'project-status', { connectionId, namespace }),
  );
  const namespaceDescription = $derived(description.result?.data ?? '');
  // The description line holds its place until the read settles, so the placeholder under it does
  // not move when the words arrive.
  const descriptionSettled = $derived(
    description.result !== undefined || description.initialError !== undefined,
  );
  const viewRows = $derived(views.result?.data ?? []);
  const failedRow = $derived(
    rows.find((row: AttentionRow) => row.kind === 'failed-runs'),
  );
</script>

{#snippet namespaceTitle()}<span class="kind">Namespace</span><code
    class="namespace"
  >
    {namespace}
  </code>{/snippet}

<PageHeader
  headingLevel={1}
  title={namespaceTitle as Snippet}
  titleText={namespace}
  description={descriptionSettled
    ? namespaceDescription === ''
      ? undefined
      : namespaceDescription
    : '\u00a0'}
>
  {#snippet actions()}
    {#if projectStatusHref !== undefined}
      <Button
        variant="secondary"
        size="sm"
        href={projectStatusHref}
        label="Project status"
      />
    {/if}
  {/snippet}
</PageHeader>

{#if failedSources.length > 0}
  <Callout variant="warning" title="Some counts could not be read">
    {#each failedSources as item (item.name)}
      <p class="failed-source">
        {item.name}: <ErrorMessage message={item.message} code={item.code} />
      </p>
    {/each}
    <p class="failed-source">
      A row that could not be read is not counted as zero.
    </p>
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

<StateGate
  state={gateState}
  noun="what needs you"
  shape={{
    kind: 'blocks',
    spaced: true,
    blocks: [
      { height: [84, 105], lines: 3, as: 'headline' },
      { height: [334, 407], lines: 5, as: 'grouped', header: true },
    ],
  }}
  empty={{
    kind: 'done',
    title: `Nothing needs you in ${namespace}`,
    description:
      'No failed runs in the last day, no stuck task queues, and no rollouts or batches waiting on you.',
    actions:
      executionsHref === undefined
        ? []
        : [
            {
              label: 'See every execution',
              href: executionsHref,
              variant: 'secondary',
            },
          ],
  }}
>
  {#if rows.length > 0}
    <Spotlight
      value={attentionHeadline(rows)}
      status="warning"
      statusLabel="Attention"
    >
      {#snippet caveat()}Counts come from Visibility, which can lag the server
        by a few seconds{/snippet}
    </Spotlight>
  {/if}
  {#if rows.length > 0 || unreadQueues > 0}
    <div class="needs">
      {#if rows.length > 0}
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
      {#if unreadQueues > 0}
        <Footnote>
          {unreadQueues} Task {unreadQueues === 1 ? 'Queue' : 'Queues'} could not
          be read and {unreadQueues === 1 ? 'is' : 'are'} not counted.
        </Footnote>
      {/if}
    </div>
  {/if}
</StateGate>

{#if gateState === 'loaded' && rows.length > 0}
  <!-- The kit's `page-layout` rule is the one step between sections. -->
  <div class="sections page-layout">
    <Section
      title="Views behind these"
      level={2}
      description={configured === false
        ? undefined
        : 'Saved Visibility queries. Open one to run it. Built-in views are read-only.'}
    >
      {#if configured === true}
        {#if views.initialError}
          <ReadFailure
            error={views.initialError}
            heading="Views"
            onretry={() => void views.refresh().catch(() => undefined)}
          />
        {:else}
          <GroupedList>
            {#each viewRows as view (view.name)}
              <GroupedListItem href={viewHref(view.name)} titleLines={2}>
                {#snippet title()}<code>{view.name}</code>{/snippet}
                {#snippet subtitle()}{viewSentence(view)}{/snippet}
              </GroupedListItem>
            {/each}
          </GroupedList>
          {#if viewRows.some((view) => view.name === recentFailuresView)}
            <div class="enrich">
              <Toggle
                id="view-enrichment"
                label="Look closer at the runs behind recent-failures"
                description="Looking closer reads the first 20 rows of the view, each as its own exact Run."
                descriptionPlacement="below"
                bind:checked={enrich}
              />
              {#if enrich}
                <div class="enriched">
                  {#if enriched.initialError}
                    <ReadFailure
                      error={enriched.initialError}
                      heading="The view"
                      onretry={() =>
                        void enriched.refresh().catch(() => undefined)}
                    />
                  {:else}
                    <StateGate
                      state={enriched.result === undefined
                        ? 'loading'
                        : 'loaded'}
                      noun="the runs behind recent-failures"
                      shape={{
                        kind: 'table',
                        labels: ['Workflow ID', 'Type', 'Details'],
                        rows: 3,
                        row: [69, 140.1],
                      }}
                    >
                      {#if enriched.result !== undefined}
                        <EnrichmentTable
                          view={recentFailuresView}
                          rows={enriched.result.data.rows}
                          runHref={(row) =>
                            resolveLink(host().links, 'run-now', {
                              connectionId,
                              namespace,
                              workflowId: row.workflowId,
                              runId: row.runId,
                            })}
                        />
                      {/if}
                    </StateGate>
                    {#if enriched.result !== undefined}
                      <Footnote>
                        The first {enriched.result.data.rows.length}{enriched
                          .result.data.pageSize >
                        enriched.result.data.rows.length
                          ? ` of ${enriched.result.data.pageSize}`
                          : ''} rows of the view, each read as its own exact Run,
                        so one can be refused without hiding the others.
                      </Footnote>
                    {/if}
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        {/if}
      {:else if configured === false}
        <Callout variant="neutral" title="Saved views are not configured here">
          Start the CLI and MCP with <code>--views-directory PATH</code> to list,
          save and run views. Until then, each row above links to the plain query
          behind it.
        </Callout>
      {:else if viewsConfigured.initialError}
        <ReadFailure
          error={viewsConfigured.initialError}
          heading="Saved views"
          onretry={() => void viewsConfigured.refresh().catch(() => undefined)}
        />
      {:else}
        <StateGate
          state="loading"
          noun="saved views"
          shape={{ kind: 'grouped', rows: 2 }}
        />
      {/if}
    </Section>
  </div>
{/if}

<style>
  /* Cinder insets a GroupedList's header and footer by a step so they line up with the row text
     inside the surface. "Needs you" is a label above a group, text outside a surface, so it shares
     the page heading's left edge. This is a page style, not an application override: the override
     budget is full. Awaits COR-2768; see documentation/temporal-ui/cinder-changes.md. */
  .needs :global(.cinder-grouped-list__header),
  .needs :global(.cinder-grouped-list__footer) {
    padding-inline: 0;
  }
  /* The toggle acts on the list above it, so it sits a sub-block step under it (closer than the
     next section, a whole section step away), and its own explanation is the toggle's description,
     which Cinder sets tight under the label. */
  .enrich {
    display: grid;
    margin-block-start: var(--cinder-space-3);
  }
  .enriched {
    margin-block-start: var(--cinder-space-3);
  }
  .failed-source {
    margin: 0;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* The namespace is an identifier, so the page title is monospace at the heading's own size. */
  .kind {
    display: block;
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
    font-weight: var(--cinder-font-normal);
    line-height: var(--cinder-leading-snug);
  }
  .namespace {
    font-size: inherit;
    font-weight: inherit;
  }
</style>

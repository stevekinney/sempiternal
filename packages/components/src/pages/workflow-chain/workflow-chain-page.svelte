<script lang="ts">
  // Every run of one workflow id, newest first, and how a trace relates them. Reads only: the
  // newest run and each run's description (`workflow.describe`), the runs Visibility lists
  // (`workflow.search`) and the relations between runs (`workflow.trace`). A build is what a run's
  // own description reports; a chain that reports none shows none.
  import type { Snippet } from 'svelte';
  import {
    Badge,
    Callout,
    DescriptionList,
    Link,
    PageHeader,
    Section,
    Select,
    Skeleton,
    Timeline,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import Footnote from '../../components/footnote.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { localTime } from '../../lib/time.js';
  import RunLine from './components/run-line.svelte';
  import {
    buildChain,
    buildChanges,
    buildSpans,
    orderEdges,
    shortRun,
    shortRunInline,
    statusWord,
    traceFacts,
    usesBuilds,
  } from './lib/chain-model.js';
  import {
    workflowIdQuery,
    workflowTypeQuery,
    withSearch,
  } from './lib/query.js';
  import {
    limitsCanReadFurther,
    traceStoppedAdvice,
    traceStoppedCopy,
  } from './lib/trace-copy.js';
  import {
    traceLimitChoices,
    traceLimitOf,
    traceLimits,
    type TraceLimitChoice,
  } from './lib/trace-limits.js';
  import { createChainReading } from './resources/chain-reading.svelte.js';

  let { workflowId }: { workflowId: string } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;

  const limit = $derived<TraceLimitChoice>(
    traceLimitOf(host().search.get('trace')),
  );
  const reading = createChainReading({
    transport,
    scope,
    workflowId: () => workflowId,
    limit: () => limit,
  });
  $effect(() => reading.activate());

  const connectionId = $derived(host().scope.connectionId);
  const namespace = $derived(host().scope.namespace);
  const data = $derived(reading.result?.data);

  const link = <Id extends 'run-now' | 'run-history'>(
    id: Id,
    target: { workflowId: string; runId: string },
  ) =>
    namespace === undefined
      ? undefined
      : resolveLink(host().links, id, {
          connectionId,
          namespace,
          workflowId: target.workflowId,
          runId: target.runId,
        });
  const executionsLink = (query: string) => {
    if (namespace === undefined) return undefined;
    const href = resolveLink(host().links, 'executions', {
      connectionId,
      namespace,
    });
    return href === undefined ? undefined : withSearch(href, { query });
  };
  const executionsHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'executions', { connectionId, namespace }),
  );
  const deploymentsLink = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'deployment-list', {
          connectionId,
          namespace,
        }),
  );

  const chain = $derived(
    data === undefined || namespace === undefined
      ? []
      : buildChain({
          workflowId,
          namespace,
          newest: data.newest,
          listed: data.listed,
          trace: data.trace,
          descriptions: data.descriptions,
        }),
  );
  const newestRunId = $derived(data?.newest.execution.runId);
  const hasBuilds = $derived(usesBuilds(chain));
  const changes = $derived(buildChanges(chain));
  const spans = $derived(buildSpans(chain));
  const facts = $derived(
    data?.trace === undefined || namespace === undefined
      ? undefined
      : traceFacts(data.trace, chain, { workflowId, namespace }),
  );
  const agedOut = $derived(
    chain.filter((run) => run.build.kind === 'aged-out'),
  );
  const byRunId = $derived(new Map(chain.map((run) => [run.runId, run])));

  const timeOf = (run: { startedAt: number | undefined }) =>
    run.startedAt === undefined
      ? { datetime: '', timestamp: 'Start time unknown' }
      : {
          datetime: new Date(run.startedAt).toISOString(),
          timestamp: localTime(run.startedAt, true),
        };

  // Newest first. A separator sits between two neighbouring runs wherever the build changed.
  const entries = $derived(
    chain.flatMap((run) => {
      const entry = {
        id: run.runId,
        ...timeOf(run),
        title: `Run ${shortRun(run.runId)}`,
        href: link('run-now', run),
        tone:
          run.status === 'completed' ? ('success' as const) : ('info' as const),
      };
      const change = changes.find((item) => item.newerRunId === run.runId);
      return change === undefined
        ? [entry]
        : [
            entry,
            {
              id: `move-${run.runId}`,
              kind: 'separator' as const,
              ...timeOf(run),
              title: `Build changed from ${change.from} to ${change.to}`,
            },
          ];
    }),
  );

  const edgeRows = $derived(
    data?.trace === undefined
      ? []
      : orderEdges(data.trace.edges, chain).map((edge, index) => {
          const seenIn = edge.observedIn;
          const eventLink = link('run-history', seenIn);
          return {
            id: `${edge.relation}-${index}`,
            relation:
              edge.relation === 'successor' ? 'Successor' : 'Parent and child',
            from: shortRun(edge.from.runId),
            fromHref: link('run-now', edge.from) ?? '',
            to: shortRun(edge.to.runId),
            toHref: link('run-now', edge.to) ?? '',
            seen: `Event ${edge.eventId} in run ${shortRunInline(seenIn.runId)}`,
            seenEvent: String(edge.eventId),
            seenRun: shortRunInline(seenIn.runId),
            seenHref:
              eventLink === undefined
                ? ''
                : withSearch(eventLink, { event: String(edge.eventId) }),
          };
        }),
  );

  const earlier = $derived(chain.filter((run) => run.runId !== newestRunId));
  const allContinued = $derived(
    earlier.length > 0 &&
      earlier.every((run) => run.status === 'continued-as-new'),
  );
  const earlierStatuses = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const run of earlier)
      if (run.status !== undefined) {
        const word = statusWord(run.status);
        counts.set(word, (counts.get(word) ?? 0) + 1);
      }
    return [...counts].map(([word, count]) => `${count} ${word.toLowerCase()}`);
  });
  const knownEvents = $derived(
    chain.flatMap((run) => (run.events === undefined ? [] : [run.events])),
  );
  const eventTotal = $derived(
    knownEvents.reduce((sum, count) => sum + count, 0),
  );
  const workflowType = $derived(data?.newest.workflowType);
  const traceRead = $derived(data?.trace !== undefined);
  const newestOpen = $derived(
    chain.find((run) => run.runId === newestRunId)?.status === 'running',
  );
  const notFound = $derived(reading.initialError?.code === 'NOT_FOUND');

  const rail = $derived.by(() => {
    const items: {
      term: string;
      definition: unknown;
      href?: string;
    }[] = [];
    if (workflowType !== undefined) {
      const href = executionsLink(workflowTypeQuery(workflowType));
      items.push({
        term: 'Workflow type',
        definition: { type: 'code', value: workflowType },
        ...(href === undefined ? {} : { href }),
      });
    }
    const runsHref = executionsLink(workflowIdQuery(workflowId));
    items.push({
      term: 'Runs',
      definition: runsSnippet,
      ...(runsHref === undefined ? {} : { href: runsHref }),
    });
    if (newestRunId !== undefined) {
      const href = link('run-now', { workflowId, runId: newestRunId });
      items.push({
        term: 'Current run',
        definition: { type: 'identifier', value: newestRunId },
        ...(href === undefined ? {} : { href }),
      });
    }
    items.push({
      term: 'Events across all runs',
      definition:
        knownEvents.length === chain.length
          ? String(eventTotal)
          : `${eventTotal} in the ${knownEvents.length} runs that report a count`,
    });
    if (hasBuilds) {
      items.push({ term: 'Build changes', definition: changesSnippet });
      items.push({
        term: 'Builds, oldest first',
        definition: spans
          .map(
            (span) =>
              `${span.label} for ${span.count} ${span.count === 1 ? 'run' : 'runs'}`,
          )
          .join(', then '),
        ...(deploymentsLink === undefined ? {} : { href: deploymentsLink }),
      });
    }
    return items;
  });

  // A column that says the same word on every row says nothing; the footnote names the relation.
  const relationsDiffer = $derived(
    new Set(edgeRows.map((row) => row.relation)).size > 1,
  );
  const columns = $derived([
    ...(relationsDiffer ? [{ key: 'relation', label: 'Relation' }] : []),
    { key: 'from', label: 'From run', monospace: true },
    { key: 'to', label: 'To run', monospace: true },
    { key: 'seen', label: 'Established by', custom: true },
  ]);
  const footnote = $derived.by(() => {
    const relations = new Set(edgeRows.map((row) => row.relation));
    const successor =
      'A successor is read from the closing Event of the run that continued, or the first Event of the run it started.';
    const child =
      "A parent and child relation is read from the parent's start-child Event.";
    return relations.has('Successor') && relations.has('Parent and child')
      ? `${successor} ${child}`
      : relations.has('Parent and child')
        ? child
        : successor;
  });
</script>

<PageHeader headingLevel={1}>
  {#snippet title()}<code class="identifier">{workflowId}</code>{/snippet}
</PageHeader>

{#if namespace === undefined}
  <Callout variant="warning" title="This page needs a namespace">
    <span>The host did not scope it to one, so there is nothing to read.</span>
  </Callout>
{:else if reading.initialError && !notFound}
  <ReadFailure
    error={reading.initialError}
    heading="The workflow chain"
    onretry={() => void reading.refresh().catch(() => undefined)}
  />
{:else}
  {#if reading.refreshError}
    <Callout variant="warning" title="The chain could not be refreshed">
      <ErrorMessage
        message={reading.refreshError.message}
        code={reading.refreshError.code}
      >
        This is the chain as it was read at {localTime(
          reading.result?.receivedAt ?? 0,
        )}.
      </ErrorMessage>
    </Callout>
  {/if}
  <div class="detail" class:single={notFound}>
    <div class="content">
      <StateGate
        state={notFound ? 'empty' : data === undefined ? 'loading' : 'loaded'}
        noun="the workflow chain"
        shape={{
          kind: 'blocks',
          spaced: true,
          // The runs and the section of relations, in the column the loaded page uses.
          blocks: [
            { height: [56, 56], lines: 2 },
            { height: [220, 220], lines: 3, as: 'grouped' },
            { height: [56, 56], lines: 2 },
            { height: [96, 96], lines: 2, as: 'card' },
            { height: [160, 160], lines: 3, as: 'card' },
          ],
        }}
        empty={{
          kind: 'not-found',
          icon: emptyIcon as Snippet,
          title: 'No workflow with this id',
          detail: notFoundDetail as Snippet,
          actions:
            executionsHref === undefined
              ? undefined
              : [{ label: 'Open Executions', href: executionsHref }],
        }}
      >
        {#if data}
          {@render chainBody(data)}
        {/if}
      </StateGate>
    </div>
    {#if data}
      <aside class="rail" aria-label="Chain details">
        <DescriptionList stack items={rail as never} />
      </aside>
    {:else if !notFound}
      <div class="rail" aria-hidden="true">
        <Skeleton variant="card" lines={6} />
      </div>
    {/if}
  </div>
{/if}

{#snippet chainBody(loaded: NonNullable<typeof data>)}
  <Section
    title="Runs, newest first"
    level={2}
    description={hasBuilds
      ? 'The only rule on this list marks where the chain moved to another worker build.'
      : 'No run of this chain reported a worker build, so none is shown.'}
  >
    <div class="runs">
      {#if loaded.listingError}
        <ReadFailure
          error={loaded.listingError}
          heading="The list of runs"
          onretry={() => void reading.refresh().catch(() => undefined)}
        />
      {/if}
      {#if agedOut.length > 0}
        <Callout variant="neutral" title="Earlier runs aged out of retention">
          <span>
            {agedOut.length === 1
              ? 'One run has'
              : `${agedOut.length} runs have`} no History left, so
            {hasBuilds ? 'where the build changed before it' : 'its build'} is not
            known.
          </span>
        </Callout>
      {/if}
      <Timeline {entries} label="Runs in this chain" variant="rail">
        {#snippet children(entry)}
          {@const run = byRunId.get(entry.id)}
          {#if run}
            <RunLine
              {run}
              current={run.runId === newestRunId}
              {traceRead}
              hideStatus={allContinued && run.runId !== newestRunId}
            />
          {/if}
        {/snippet}
      </Timeline>
    </div>
  </Section>

  <Section
    title="How the trace reads this chain"
    level={2}
    description="Each relation, with the Event that established it."
  >
    <div class="trace">
      <Select
        id="trace-limit"
        label="Trace limits"
        size="sm"
        value={limit}
        onchange={(event) => {
          const next = event.currentTarget.value;
          host().setSearch({ trace: next === 'default' ? undefined : next });
        }}
        options={traceLimitChoices.map((key) => ({
          value: key,
          label: traceLimits[key].label,
        }))}
      />
      {#if loaded.traceError}
        <ReadFailure
          error={loaded.traceError}
          heading="The trace"
          onretry={() => void reading.refresh().catch(() => undefined)}
        />
      {:else if facts?.partial}
        <Callout
          variant="warning"
          title={limitsCanReadFurther(facts)
            ? 'The trace stopped early'
            : 'The trace could not read every run'}
        >
          <span>
            {traceStoppedCopy(facts, agedOut.length)}
            {traceStoppedAdvice}
            {#if limitsCanReadFurther(facts)}
              Raise <code>maxRuns</code> up to 32, or
              <code>maxEventsPerRun</code> up to 2000, to read further.
            {/if}
          </span>
        </Callout>
      {:else if facts}
        <Callout
          variant="neutral"
          title={newestOpen
            ? 'The trace read every run so far'
            : 'The trace is complete'}
        >
          <span>
            {newestOpen
              ? 'The newest run is still open, so a later Event can add a relation.'
              : 'Every run was read to its end.'}
            Limits: <code>maxRuns</code>
            {facts.limits.maxRuns} and <code>maxEventsPerRun</code>
            {facts.limits.maxEventsPerRun}.
          </span>
        </Callout>
      {/if}
      {#if edgeRows.length > 0}
        <div>
          <FitTable caption="Relations between runs" {columns} rows={edgeRows}>
            {#snippet cell({ row })}
              {#if row.seenHref}
                <Link href={String(row.seenHref)}>
                  Event {row.seenEvent} in run <code>{row.seenRun}</code>
                </Link>
              {:else}
                Event {row.seenEvent} in run <code>{row.seenRun}</code>
              {/if}
            {/snippet}
          </FitTable>
          <Footnote>{footnote}</Footnote>
        </div>
      {:else if loaded.trace}
        <Footnote>
          The trace found no relation between runs: this workflow id has one run
          and started no child.
        </Footnote>
      {/if}
    </div>
  </Section>
{/snippet}

{#snippet notFoundDetail()}
  <code>{namespace}</code> has no run of <code>{workflowId}</code>, open or
  closed.
{/snippet}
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
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
{/snippet}
{#snippet runsSnippet()}
  {chain.length}{#if allContinued}, each one but the last
    <StatusBadge
      word="Continued as new"
    />{:else if earlierStatuses.length > 0}, earlier:
    {earlierStatuses.join(', ')}{/if}
{/snippet}
{#snippet changesSnippet()}
  {changes.length}{#if changes.length > 0 && allContinued}, each where a run
    <StatusBadge word="Continued as new" />{/if}
{/snippet}

<style>
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 15rem);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .content {
    display: grid;
    gap: var(--cinder-space-6);
    min-inline-size: 0;
  }
  .runs,
  .trace {
    display: grid;
    gap: var(--cinder-space-4);
  }
  /* On a touch screen the copy button beside an identifier is a 44px target, like the buttons. */
  @media (any-pointer: coarse) {
    .rail :global(button) {
      min-block-size: var(--cinder-touch-target-min, 2.75rem);
      min-inline-size: var(--cinder-touch-target-min, 2.75rem);
    }
  }
  code,
  .runs :global(.cinder-timeline-item__title) {
    font-family: var(--cinder-font-mono);
  }
  .detail.single {
    grid-template-columns: minmax(0, 1fr);
  }
  @media (max-width: 1100px) {
    .detail {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>

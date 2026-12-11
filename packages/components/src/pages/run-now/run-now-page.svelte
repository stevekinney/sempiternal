<script lang="ts">
  // What a run is doing now. An open run leads with what it is waiting on, a closed run with how
  // it ended; both say it once, in the headline, and the chart, the cited events and the run's
  // facts follow. Everything comes from one reading of the run, shared with the frame above (the
  // header badge and the tabs derive from the same runState), plus the History read here, which an
  // open run keeps following. Reads only: `workflow.explain`, `workflow.describe`,
  // `workflow.result`, `workflow.stack-trace` on request, and `attached-nexus.describe` for each
  // pending Nexus operation.
  import { untrack } from 'svelte';
  import {
    Callout,
    Link,
    Section,
    Spotlight,
    StatusDot,
    Text,
  } from '@lostgradient/cinder';
  import { createHistoryResource, getTemporalTransport } from 'temporal-svelte';
  import {
    TemporalOperationError,
    workflowOperations,
    type WorkflowExecution,
  } from 'sempiternal-web';
  import ClosedResult from '../../components/run/closed-result.svelte';
  import ExplanationPanel from '../../components/run/explanation-panel.svelte';
  import Frontier from '../../components/run/frontier.svelte';
  import NowLoading from '../../components/run/now-loading.svelte';
  import RunBody from '../../components/run/run-body.svelte';
  import RunDetails from '../../components/run/run-details.svelte';
  import { getRunContext } from '../../components/run/run-reading.svelte.js';
  import StackTrace from '../../components/run/stack-trace.svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import {
    caveatOf,
    headlineOf,
    headlineText,
  } from '../../lib/run/explanation.js';
  import { shortRun, withQuery } from '../../lib/run/identifiers.js';
  import {
    activityNameAt,
    eventMilliseconds,
    itemsOf,
  } from '../../lib/run/run-derivations.js';
  import {
    historyLengthOf,
    resetRunIdOf,
    versioningOf,
  } from '../../lib/run/run-versioning.js';
  import {
    describeAttachedNexus,
    type AttachedNexus,
  } from '../../lib/run/operations.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';

  const run = getRunContext();
  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const reading = $derived(run().reading);
  const data = $derived(reading.result?.data);
  const runState = $derived(run().state);
  const closed = $derived(runState?.phase === 'closed');
  const description = $derived(data?.description);

  const execution = $derived<WorkflowExecution>({
    kind: 'workflow-execution',
    connectionId: host().scope.connectionId,
    namespace: host().scope.namespace ?? '',
    workflowId: run().workflowId,
    runId: run().runId,
  });
  const linkTarget = $derived({
    connectionId: execution.connectionId,
    namespace: execution.namespace,
    workflowId: execution.workflowId,
    runId: execution.runId,
  });
  const link = (id: 'run-history' | 'run-actions' | 'run-messages') =>
    resolveLink(host().links, id, linkTarget);

  // The History this page has read: the first page, then the rest for a closed run, and for an open
  // run a long poll that adds each new event as it is recorded.
  const history = createHistoryResource({
    transport,
    readExecution: () => execution,
    pageSize: 500,
  });
  // Activation is a lease. It is taken without tracking what it reads, so the lease is held for as long
  // as the page is, and a new History page does not release it and tear the follow down.
  $effect(() => untrack(() => history.activate()));
  const historyIndex = $derived(history.read.result?.data);
  const events = $derived(historyIndex?.events ?? []);
  let pagesRead = 0;
  // The page is kept when the address moves to another run, and each run gets its own twenty pages.
  let shownRun = untrack(() => execution.runId);
  $effect(() => {
    const id = execution.runId;
    untrack(() => {
      if (id === shownRun) return;
      shownRun = id;
      pagesRead = 0;
    });
  });
  // A run is followed once: when the follow ends (the run closed, a gap, an error) the page says
  // so, and does not start another, which a closed stream would answer at once, again and again.
  let followedRun: string | undefined;
  $effect(() => {
    const loaded = historyIndex;
    if (loaded === undefined || runState === undefined) return;
    untrack(() => {
      if (runState.phase === 'open') {
        if (followedRun !== execution.runId) {
          followedRun = execution.runId;
          void history.connect().catch(() => undefined);
        }
      } else if (loaded.cursor !== undefined && pagesRead < 20) {
        pagesRead += 1;
        void history.loadMore().catch(() => undefined);
      }
    });
  });
  // A new event can change what the run is waiting on, so the reading is refreshed when one lands.
  let lastEvent: string | undefined;
  $effect(() => {
    const last = events.at(-1)?.eventId;
    untrack(() => {
      if (last === undefined) return;
      if (lastEvent !== undefined && last !== lastEvent)
        void reading.refresh().catch(() => undefined);
      lastEvent = last;
    });
  });

  // `workflow.result` waits for a close event, so it is read only once the run is known closed.
  let follow = $state(false);
  const result = createReadOperation({
    operation: workflowOperations.result,
    transport,
    scope: () => host().scope,
    readInput: () => ({ execution, followRuns: follow }),
    enabled: () => closed,
    keepPrevious: true,
    // A closed run's result is kept across a refresh of the same run, never into another run.
    keepWithin: () => execution.runId,
  });
  $effect(() => result.activate());
  // A read the page holds back is not started by being enabled later, so the page starts it when it learns the run has closed.
  $effect(() => {
    if (closed) untrack(() => void result.refresh().catch(() => undefined));
  });

  const explanation = $derived(
    data?.explain.state === 'read' ? data.explain.explanation : undefined,
  );
  const zero = $derived.by(() => {
    const start = description?.startTime;
    if (start !== undefined)
      return Number(start.seconds) * 1000 + Math.floor(start.nanos / 1e6);
    const first = events[0];
    return (first === undefined ? undefined : eventMilliseconds(first)) ?? 0;
  });
  // Now, for an open run: the later of when the server last looked and the last event it recorded.
  const nowMilliseconds = $derived.by(() => {
    if (closed || runState === undefined) return undefined;
    const last = events.at(-1);
    return Math.max(
      explanation?.workflow.observedAt ?? 0,
      last === undefined ? 0 : (eventMilliseconds(last) ?? 0),
      zero,
    );
  });
  const items = $derived(itemsOf(events, { zero, nowMilliseconds }));
  // The last step the chart shows as failed, which a failed run's result names under its message.
  const failedStep = $derived(
    closed ? items.findLast((item) => item.outcome === 'failed') : undefined,
  );

  // Each pending Nexus operation is described once, by the Event that scheduled it.
  let nexus = $state.raw<ReadonlyMap<string, AttachedNexus | 'unavailable'>>(
    new Map(),
  );
  const requested = new Set<string>();
  // The descriptions belong to the run they were read for: a Nexus operation of another run can
  // have the same scheduled Event id, so a run change forgets them and a late answer is dropped.
  let nexusRunId: string | undefined;
  $effect(() => {
    const runId = execution.runId;
    if (runId !== nexusRunId) {
      nexusRunId = runId;
      nexus = new Map();
      // The markers go with the descriptions, so coming back to a run reads its operations again.
      requested.clear();
    }
    const work =
      explanation?.blocking.state === 'observed-pending-work'
        ? explanation.blocking.work
        : [];
    for (const item of work) {
      if (item.kind !== 'nexus' || item.eventId === undefined) continue;
      const key = `${execution.runId}:${item.eventId}`;
      if (requested.has(key)) continue;
      requested.add(key);
      const scheduledEventId = item.eventId;
      void transport()
        .execute(describeAttachedNexus, { execution, scheduledEventId })
        .then(
          (described) => {
            if (nexusRunId !== runId) return;
            nexus = new Map(nexus).set(scheduledEventId, described);
          },
          (error: unknown) => {
            if (!(error instanceof TemporalOperationError)) throw error;
            if (nexusRunId !== runId) return;
            nexus = new Map(nexus).set(scheduledEventId, 'unavailable');
          },
        );
    }
  });

  const headline = $derived(
    explanation === undefined
      ? undefined
      : headlineOf(
          explanation,
          (item) =>
            item.kind === 'activity'
              ? (activityNameAt(events, item.eventId) ?? item.id)
              : item.id,
          runState?.phase === 'open' ? runState.workers : 'unknown',
        ),
  );
  const caveatSentence = $derived(
    explanation === undefined ? undefined : caveatOf(explanation),
  );
  const open = $derived(runState?.phase === 'open' ? runState : undefined);

  const queueName = $derived(open?.queue);
  const taskQueueHref = $derived(
    queueName === undefined
      ? undefined
      : resolveLink(host().links, 'task-queue', {
          connectionId: execution.connectionId,
          namespace: execution.namespace,
          taskQueue: queueName,
          taskType: 'workflow',
        }),
  );
  const queueFacts = $derived.by(() => {
    const facts: { term: string; definition: unknown; href?: string }[] = [];
    const observed = explanation?.taskQueue;
    if (observed === undefined) return facts;
    if (observed.state !== 'observed')
      return [{ term: 'Queue', definition: `Unavailable: ${observed.code}` }];
    facts.push({
      term: 'Queue',
      definition: { type: 'code', value: observed.name },
      ...(taskQueueHref === undefined ? {} : { href: taskQueueHref }),
    });
    // The warning under the headline says no worker polls the queue, and links to diagnose it, so
    // the rail neither counts zero pollers nor repeats the link.
    if (open?.workers !== 'none')
      facts.push({
        term: 'Recent pollers',
        definition:
          observed.recentPollers.state === 'reported'
            ? String(observed.recentPollers.count)
            : `Unavailable: ${observed.recentPollers.code}`,
      });
    const statistics = observed.statistics;
    // A backlog of nothing is no information; it shows only when there is work waiting or the read failed.
    if (
      statistics.state === 'reported' &&
      statistics.approximateBacklogCount !== '0'
    )
      facts.push({
        term: 'Backlog',
        definition: `${statistics.approximateBacklogCount} waiting`,
      });
    if (statistics.state === 'unreported')
      facts.push({ term: 'Backlog', definition: 'Not reported by the server' });
    if (statistics.state === 'unavailable')
      facts.push({
        term: 'Backlog',
        definition: `Unavailable: ${statistics.code}`,
      });
    return facts;
  });

  const versioning = $derived(
    description === undefined ? undefined : versioningOf(description),
  );
  const actionsHref = $derived(link('run-actions'));
  // A closed run's version cannot change, so its rail never offers to change it.
  const changeVersionHref = $derived(
    closed || actionsHref === undefined
      ? undefined
      : withQuery(actionsHref, { action: 'version' }),
  );
  const deploymentHref = $derived.by(() => {
    const deployment = versioning?.deployment;
    return deployment === undefined
      ? undefined
      : resolveLink(host().links, 'deployment-list', {
          connectionId: execution.connectionId,
          namespace: execution.namespace,
        });
  });
  const historyHref = $derived(link('run-history'));
  const eventHref = (eventId: string) =>
    historyHref === undefined
      ? undefined
      : withQuery(historyHref, { event: eventId });
  const resetRun = $derived(
    closed && description !== undefined ? resetRunIdOf(description) : undefined,
  );
  const resetHref = $derived(
    resetRun === undefined
      ? undefined
      : resolveLink(host().links, 'run-now', {
          ...linkTarget,
          runId: resetRun,
        }),
  );

  // The page holds its placeholder until what it draws has been read, so nothing moves when it lands.
  const ready = $derived(
    data !== undefined &&
      historyIndex !== undefined &&
      (!closed ||
        result.result !== undefined ||
        result.initialError !== undefined),
  );
  const failed = $derived(
    description !== undefined &&
      runState?.phase === 'closed' &&
      runState.status === 'failed',
  );

  const connection = $derived(history.connectionState);
  const gap = $derived(
    connection === 'gap' ||
      (historyIndex !== undefined && historyIndex.gaps.length > 0),
  );
</script>

{#snippet headlineValue()}
  {#if headline?.kind === 'waiting'}
    Waiting on {headline.noun}{#if headline.name !== undefined}{' '}<code>
        {headline.name}
      </code>{/if}{#if headline.more > 0}{' '}and {headline.more} more{/if}
  {:else if headline !== undefined}
    {headlineText(headline)}
  {/if}
{/snippet}

{#snippet chart()}
  <div data-shape-block="chart">
    <Section title="Over time" level={2}>
      <div class="over-time">
        {#if open !== undefined && (connection === 'idle' || connection === 'connecting' || connection === 'following') && !gap}
          <span class="following">
            <!-- With no worker the run will not progress by itself, so following it is not a good sign and the dot is not green. -->
            <StatusDot
              status={open.workers === 'none' ? 'neutral' : 'online'}
              label="Following new events"
            />
          </span>
        {/if}
        {#if gap}
          <Callout variant="warning" title="History has a gap">
            A page of History could not be read, so the chart may be missing
            work between the events either side of it.
          </Callout>
        {:else if history.connectionError !== undefined}
          <Callout variant="warning" title="New events are no longer followed">
            <ErrorMessage
              message={history.connectionError.message}
              code={history.connectionError.code}
            />
          </Callout>
        {:else if history.paginationError !== undefined}
          <Callout variant="warning" title="Some History could not be read">
            <ErrorMessage
              message={history.paginationError.message}
              code={history.paginationError.code}
            />
          </Callout>
        {:else if historyIndex?.truncated}
          <Text variant="caption">
            The chart draws the most recent events this page keeps.
          </Text>
        {/if}
        {#if items.length === 0}
          <!-- With nothing to draw, a chart is only an axis, so the section says so in a line. -->
          <Text as="p" data-over-time-empty>
            {#if closed}
              This run started no activities, timers or child workflows.
            {:else}
              Nothing has started yet. Activities, timers and child workflows
              appear here as they begin.
            {/if}
          </Text>
        {:else}
          <Frontier
            {items}
            asOfMs={nowMilliseconds === undefined
              ? null
              : nowMilliseconds - zero}
            colorBy={closed ? 'outcome' : 'kind'}
            {eventHref}
          />
        {/if}
      </div>
    </Section>
  </div>
{/snippet}

{#snippet details(placement: 'rail' | 'disclosure')}
  {#if versioning !== undefined}
    <RunDetails
      {placement}
      events={description === undefined
        ? undefined
        : historyLengthOf(description)}
      queue={closed || queueFacts.length === 0
        ? undefined
        : { facts: queueFacts }}
      {versioning}
      {changeVersionHref}
      diagnoseHref={open?.workers === 'none' ? undefined : taskQueueHref}
      {deploymentHref}
    />
  {/if}
{/snippet}

{#if reading.initialError}
  <ReadFailure
    error={reading.initialError}
    heading="The run"
    onretry={() => void reading.refresh().catch(() => undefined)}
  />
{:else if data === undefined || runState === undefined}
  <NowLoading shape="open" />
{:else if !ready}
  <NowLoading shape={closed ? (failed ? 'closed-failed' : 'closed') : 'open'} />
{:else}
  <RunBody>
    {#snippet rail()}{@render details('rail')}{/snippet}

    {#if reading.refreshError}
      <Callout variant="warning" title="The run could not be refreshed">
        <ErrorMessage
          message={reading.refreshError.message}
          code={reading.refreshError.code}
        >
          This is the run as it was read at an earlier time.
        </ErrorMessage>
      </Callout>
    {/if}

    {#if runState.phase === 'closed' && description !== undefined}
      <div data-shape-block="result">
        {#if resetRun !== undefined}
          <Callout variant="neutral" title="This run was reset">
            {#if resetHref !== undefined}
              <Link href={resetHref} underline="always">
                Run <code>{shortRun(resetRun)}</code>
              </Link> carries on from it.
            {:else}
              Run <code>{shortRun(resetRun)}</code> carries on from it.
            {/if}
          </Callout>
        {/if}
        <ClosedResult
          {execution}
          {description}
          reading={result}
          bind:follow
          {failedStep}
        />
      </div>
      {@render chart()}
      {@render details('disclosure')}
    {:else}
      {#if explanation !== undefined && headline !== undefined}
        <div class="focal" data-shape-block="headline">
          {#if caveatSentence !== undefined}
            <Spotlight value={headlineValue as never}>
              {#snippet caveat()}{caveatSentence}{/snippet}
            </Spotlight>
          {:else}
            <Spotlight value={headlineValue as never} />
          {/if}
          {#if open?.workers === 'none'}
            <Callout variant="warning">
              No worker polls <code>{open.queue}</code>, so nothing here will
              progress.
              {#if taskQueueHref !== undefined}
                <Link href={taskQueueHref} underline="always">
                  Diagnose this queue
                </Link>
              {/if}
            </Callout>
          {/if}
        </div>
        <ExplanationPanel {execution} {explanation} {events} {zero} {nexus}>
          {#snippet between()}{@render chart()}{/snippet}
        </ExplanationPanel>
      {:else}
        <Callout
          variant="warning"
          title="What the run is waiting on could not be read"
        >
          <ErrorMessage
            message="The explanation of this run did not come back, so the headline and the pending work are not shown."
            code={data.explain.state === 'failed'
              ? data.explain.code
              : 'UNAVAILABLE'}
          />
        </Callout>
        {@render chart()}
      {/if}
      {@render details('disclosure')}
      <div data-shape-block="stack">
        <StackTrace {execution} canAsk={open?.workers !== 'none'} />
      </div>
    {/if}
  </RunBody>
{/if}

<style>
  .focal {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .over-time {
    display: grid;
    gap: var(--cinder-space-3);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

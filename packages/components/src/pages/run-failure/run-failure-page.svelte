<script lang="ts">
  // Why a run failed. The root cause leads: its message is the headline, what it was raised in, and
  // whether it could have been retried; then the layers that wrapped it, from the cause out to the
  // run, each with the events that record it so the reader follows one path. Only a run that closed
  // with a failure has this tab (the frame decides that once, and sends any other run's address to
  // Now). It reads `workflow.result` for the failure and the History for the events that cite it,
  // and, when the failure came up through a child workflow, the child's History too. Reads only.
  import { untrack } from 'svelte';
  import {
    Badge,
    Callout,
    CodeBlock,
    Collapsible,
    Link,
    Section,
    Skeleton,
    Spotlight,
    Text,
    VisuallyHidden,
  } from '@lostgradient/cinder';
  import { createHistoryResource, getTemporalTransport } from 'temporal-svelte';
  import {
    TemporalOperationError,
    workflowOperations,
    type HistoryEvent,
    type WorkflowExecution,
  } from 'sempiternal-web';
  import { getRunContext } from '../../components/run/run-reading.svelte.js';
  import ErrorMessage from '../../components/error-message.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import {
    activityOf,
    chainOf,
    placeholderChain,
    hasNexusFailure,
    retryabilityOf,
    type FailureLayer,
    type LayerEvent,
    type ScopeEvents,
  } from '../../lib/run/failure-chain.js';
  import { withQuery } from '../../lib/run/identifiers.js';
  import { readHistory } from '../../lib/run/operations.js';
  import '../../page-layout.css';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';

  const run = getRunContext();
  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const reading = $derived(run().reading);
  const data = $derived(reading.result?.data);
  const runState = $derived(run().state);
  const closed = $derived(runState?.phase === 'closed');

  const execution = $derived<WorkflowExecution>({
    kind: 'workflow-execution',
    connectionId: host().scope.connectionId,
    namespace: host().scope.namespace ?? '',
    workflowId: run().workflowId,
    runId: run().runId,
  });

  // The failure itself: `workflow.result` returns the recorded close event's failure.
  const result = createReadOperation({
    operation: workflowOperations.result,
    transport,
    scope: () => host().scope,
    readInput: () => ({ execution, followRuns: false }),
    enabled: () => closed,
    keepPrevious: true,
    // A failure is kept across a refresh of the same run, never into another run.
    keepWithin: () => execution.runId,
  });
  $effect(() => result.activate());
  // A read the page holds back is not started by being enabled later, so the page starts it when it learns the run has closed.
  $effect(() => {
    if (closed) untrack(() => void result.refresh().catch(() => undefined));
  });

  // The events that cite each layer: this run's History, read to its end.
  const history = createHistoryResource({
    transport,
    readExecution: () => execution,
    pageSize: 500,
    // Twenty pages of 500, all of them: the default keeps only the newest 2,000 events, which
    // would drop the start of a long run without a word.
    retention: 20 * 500,
  });
  $effect(() => untrack(() => history.activate()));
  const historyIndex = $derived(history.read.result?.data);
  let pagesRead = 0;
  $effect(() => {
    const loaded = historyIndex;
    if (loaded === undefined) return;
    untrack(() => {
      if (loaded.cursor !== undefined && pagesRead < 20) {
        pagesRead += 1;
        void history.loadMore().catch(() => undefined);
      }
    });
  });
  // The History is read to its end, to twenty pages, or to the page that could not be read: a page
  // that fails stops the reading and is said, and the events read so far are cited.
  const paginationError = $derived(history.paginationError);
  const historyDone = $derived(
    historyIndex !== undefined &&
      (historyIndex.cursor === undefined ||
        pagesRead >= 20 ||
        paginationError !== undefined),
  );
  const historyTruncated = $derived(
    historyDone &&
      (historyIndex?.cursor !== undefined ||
        historyIndex?.truncated === true) &&
      paginationError === undefined,
  );
  const events = $derived<readonly HistoryEvent[]>(historyIndex?.events ?? []);

  const outcome = $derived(result.result?.data);
  const failure = $derived(
    outcome?.status === 'failed' ? outcome.failure : undefined,
  );

  // The child runs the failure passed through are found from the failure alone, then each one's
  // History is read once, so a layer inside a child can cite the events that record it.
  const firstPass = $derived(
    outcome === undefined
      ? undefined
      : chainOf({ failure, events: events as ScopeEvents }),
  );
  type ChildReading =
    | { state: 'read'; events: readonly HistoryEvent[] }
    | { state: 'unreadable'; code: string; message: string };
  let childReadings = $state.raw<ReadonlyMap<string, ChildReading>>(new Map());
  const requested = new Set<string>();
  $effect(() => {
    const children = firstPass?.children ?? [];
    for (const child of children) {
      const key = `${execution.runId}:${child.workflowId}`;
      if (requested.has(key)) continue;
      requested.add(key);
      const childId = child.workflowId;
      const parentRunId = execution.runId;
      if (child.runId === undefined) {
        childReadings = new Map(childReadings).set(childId, {
          state: 'unreadable',
          code: 'NOT_FOUND',
          message: 'The failure does not name the child run.',
        });
        continue;
      }
      const childExecution: WorkflowExecution = {
        ...execution,
        workflowId: childId,
        runId: child.runId,
      };
      void (async () => {
        // A child's History is read to its end or to twenty pages of 500, and a child read only in
        // part is said to be unreadable rather than cited from a prefix of its events.
        const entries: HistoryEvent[] = [];
        let cursor: string | undefined;
        for (let pages = 0; pages < 20; pages += 1) {
          const page = await transport().execute(readHistory, {
            execution: childExecution,
            pageSize: 500,
            ...(cursor === undefined ? {} : { cursor }),
          });
          entries.push(...page.entries);
          cursor = page.cursor;
          if (cursor === undefined) return entries;
        }
        throw new TemporalOperationError({
          code: 'INTERNAL',
          operationId: readHistory.descriptor.id,
          message:
            'The child run has more History than is read here, so its events are not cited.',
          retry: 'unknown',
          outcome: 'not-dispatched',
        });
      })().then(
        (read) => {
          // An answer for the run the page has since left is not this run's child.
          if (parentRunId !== execution.runId) return;
          childReadings = new Map(childReadings).set(childId, {
            state: 'read',
            events: read,
          });
        },
        (error: unknown) => {
          if (parentRunId !== execution.runId) return;
          childReadings = new Map(childReadings).set(childId, {
            state: 'unreadable',
            code:
              error instanceof TemporalOperationError
                ? error.detail.code
                : 'INTERNAL',
            message:
              error instanceof TemporalOperationError
                ? error.detail.message
                : 'The request could not be completed.',
          });
        },
      );
    }
  });
  // The page is kept when the address moves to another run's Failure, so what was read for one run
  // (its pages, its children) is never read as another's.
  let shownRun = untrack(() => execution.runId);
  $effect(() => {
    const id = execution.runId;
    untrack(() => {
      if (id === shownRun) return;
      shownRun = id;
      pagesRead = 0;
      childReadings = new Map();
      requested.clear();
    });
  });
  const childrenDone = $derived(
    (firstPass?.children ?? []).every((child) =>
      childReadings.has(child.workflowId),
    ),
  );

  const chain = $derived(
    outcome === undefined || !historyDone || !childrenDone
      ? undefined
      : chainOf({
          failure,
          events: events as ScopeEvents,
          childEvents: new Map(
            [...childReadings].map(([id, one]) => [
              id,
              one.state === 'read' ? one.events : ('unreadable' as const),
            ]),
          ),
        }),
  );
  const unreadable = $derived(
    [...childReadings].filter(([, one]) => one.state === 'unreadable') as [
      string,
      Extract<ChildReading, { state: 'unreadable' }>,
    ][],
  );

  const linkTarget = $derived({
    connectionId: execution.connectionId,
    namespace: execution.namespace,
  });
  // An event is cited by the History page of the run it happened in.
  const eventHref = (layer: FailureLayer, cited: LayerEvent) => {
    const id =
      layer.scope.kind === 'child'
        ? layer.scope.runId === undefined
          ? undefined
          : { workflowId: layer.scope.workflowId, runId: layer.scope.runId }
        : { workflowId: run().workflowId, runId: run().runId };
    if (id === undefined) return undefined;
    const base = resolveLink(host().links, 'run-history', {
      ...linkTarget,
      ...id,
    });
    return base === undefined
      ? undefined
      : withQuery(base, { event: cited.eventId });
  };
  const childHref = (layer: FailureLayer) => {
    if (layer.scope.kind !== 'child' || layer.scope.runId === undefined)
      return undefined;
    return resolveLink(host().links, 'run-failure', {
      ...linkTarget,
      workflowId: layer.scope.workflowId,
      runId: layer.scope.runId,
    });
  };
  const childId = (layer: FailureLayer) =>
    layer.scope.kind === 'child' ? layer.scope.workflowId : undefined;

  // While the failure is read the page draws the common shape of one, held in its own metrics with
  // a placeholder over it, so the placeholder is the loaded page's own size at every width.
  const holding = $derived(chain === undefined);
  const shown = $derived(chain ?? placeholderChain);
  const root = $derived(shown.root);
  const wrappers = $derived(shown.wrappers);
  const retryability = $derived(retryabilityOf(root, wrappers));
  const activityName = $derived(activityOf(root, wrappers));
  const rootCause = $derived(root.message ?? root.label);
</script>

{#snippet citedEvents(layer: FailureLayer)}
  {#if layer.events.length > 0}
    <ul class="events">
      {#each layer.events as cited (cited.eventId)}
        {@const href = eventHref(layer, cited)}
        <li>
          <span class="event">
            {#if href !== undefined}
              <Link {href} variant="more">
                <!-- One span, so the link's flex face keeps the spaces between its words. -->
                <span>Event <code>#{cited.eventId}</code> {cited.type}</span>
              </Link>
            {:else}
              <span>Event <code>#{cited.eventId}</code> {cited.type}</span>
            {/if}
          </span>
          <span class="note">{cited.note}</span>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#if reading.initialError}
  <ReadFailure
    error={reading.initialError}
    heading="The run"
    onretry={() => void reading.refresh().catch(() => undefined)}
  />
{:else if result.initialError}
  <ReadFailure
    error={result.initialError}
    heading="The failure"
    onretry={() => void result.refresh().catch(() => undefined)}
  />
{:else if history.read.initialError && historyIndex === undefined}
  <ReadFailure
    error={history.read.initialError}
    heading="The History"
    onretry={() => void history.read.refresh().catch(() => undefined)}
  />
{:else}
  <div
    class="page-layout"
    data-run-failure={holding ? undefined : ''}
    data-failure-loading={holding ? '' : undefined}
    data-failure-state={holding ? undefined : shown.state}
    aria-busy={holding}
  >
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
    <div class="hold" data-shape-block="root">
      <div class="focal held" inert={holding} aria-hidden={holding}>
        <Spotlight value={rootCause} status="danger" statusLabel="Root cause" />
        <div class="origin">
          {#if shown.state === 'not-recorded'}
            <Text as="p" data-failure-not-recorded>
              The server did not record this failure's body, so it is read from
              the event that closed the run.
            </Text>
          {:else}
            <div class="said">
              <Text as="p">
                {#if activityName !== undefined}Raised inside activity <code>
                    {activityName}
                  </code>{:else if hasNexusFailure([root, ...wrappers])}Raised
                  during a Nexus operation{:else}Raised inside the workflow code{/if}{#if childId(root) !== undefined},
                  in
                  {#if childHref(root) !== undefined}<Link
                      underline="always"
                      href={childHref(root)}
                    >
                      <code>{childId(root)}</code>
                    </Link>{:else}<code>{childId(root)}</code>{/if}{/if}.
              </Text>
              <!-- Whether it could have been retried is a line of its own, one line whichever it is, so
               a failure that cannot be retried and one that ran out of retries are the same height. -->
              {#if retryability !== undefined}
                <Text as="p" data-failure-retry={retryability}>
                  {#if retryability === 'non-retryable'}
                    <Badge size="sm" variant="warning">Non-retryable</Badge>
                  {:else if retryability === 'exhausted'}
                    Retryable; its retries ran out.
                  {:else}
                    Retryable.
                  {/if}
                </Text>
              {/if}
            </div>
          {/if}
          {@render citedEvents(root)}
          {#if root.stack !== undefined}
            <Collapsible
              variant="disclosure"
              trigger={`Stack trace, ${root.stackLines} ${root.stackLines === 1 ? 'line' : 'lines'}`}
            >
              <CodeBlock code={root.stack} language="text" wrap />
            </Collapsible>
          {/if}
        </div>
      </div>
      {#if holding}
        <div class="cover"><Skeleton height="100%" width="100%" /></div>
      {/if}
    </div>

    {#if paginationError !== undefined && !holding}
      <Callout variant="warning" title="Some History could not be read">
        <ErrorMessage
          message={paginationError.message}
          code={paginationError.code}
        >
          The events cited below are the ones read before it.
        </ErrorMessage>
      </Callout>
    {:else if historyTruncated && !holding}
      <Text variant="caption">
        The page read the first 10,000 events, so a later event is not cited.
      </Text>
    {/if}

    {#each unreadable as [workflowId, one] (workflowId)}
      <Callout
        variant="neutral"
        title="The History of a child workflow cannot be read"
        data-child-unreadable={one.code}
      >
        {#if one.code === 'FORBIDDEN' || one.code === 'UNAUTHENTICATED'}
          You may read this run but not <code>{workflowId}</code>, so the events
          inside it are not cited.
          <code class="error-code">{one.code}</code>
        {:else}
          <ErrorMessage message={one.message} code={one.code}>
            The events inside <code>{workflowId}</code> are not cited.
          </ErrorMessage>
        {/if}
      </Callout>
    {/each}

    {#if wrappers.length > 0}
      <div data-shape-block="chain">
        <Section title="Then it wrapped" level={2}>
          <div class="hold">
            <ol
              class="chain held"
              aria-label="Failure chain"
              inert={holding}
              aria-hidden={holding}
            >
              {#each wrappers as layer (layer.id)}
                <li class="layer" data-failure-layer={layer.kind}>
                  <span class="marker" aria-hidden="true"></span>
                  <div class="body">
                    <div class="head">
                      <span class="label">{layer.label}</span>
                      {#if layer.type !== undefined}
                        <Badge size="sm" monospace>{layer.type}</Badge>
                      {/if}
                    </div>
                    {#if layer.message !== undefined}
                      <Text>{layer.message}</Text>
                    {/if}
                    {@render citedEvents(layer)}
                  </div>
                </li>
              {/each}
            </ol>
            {#if holding}
              <div class="cover"><Skeleton height="100%" width="100%" /></div>
            {/if}
          </div>
        </Section>
      </div>
    {/if}
    <!-- Last, so it takes no part in the column's rhythm. -->
    {#if holding}<VisuallyHidden>Loading the failure</VisuallyHidden>{/if}
  </div>
{/if}

<style>
  /* A block that is still being read keeps its own size, hidden, with a placeholder laid over it. */
  .hold {
    position: relative;
  }
  [data-failure-loading] .held {
    visibility: hidden;
  }
  .cover {
    position: absolute;
    inset: 0;
  }
  .focal {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .origin {
    display: grid;
    gap: var(--cinder-space-3);
    min-inline-size: 0;
  }
  .events {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: var(--cinder-space-1);
  }
  /* An event is a link, then a gap, then what it says about the layer in quiet text. */
  .events li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-1) var(--cinder-space-4);
    align-items: baseline;
  }
  .event {
    display: inline-flex;
    align-items: center;
  }
  .said {
    display: grid;
    gap: var(--cinder-space-1);
  }
  /* On a touch screen a link's hit area is 44px, so each row is that tall and the areas touch
     without overlapping: the 44px is the rhythm. */
  @media (pointer: coarse) {
    .events {
      gap: 0;
    }
    /* The link is a row of its own, 44px tall, with its note under it, so the link's hit area
       never reaches into the row above or below. */
    .events li {
      display: grid;
      justify-items: start;
      gap: 0;
    }
    .event {
      min-block-size: 44px;
    }
  }
  .note {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  /* The chain is a rail drawn by the page: a line down the left with a dot at each layer. */
  .chain {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
  }
  .layer {
    position: relative;
    display: grid;
    grid-template-columns: 1rem minmax(0, 1fr);
    gap: var(--cinder-space-3);
    padding-block-end: var(--cinder-space-5);
  }
  .layer:last-child {
    padding-block-end: 0;
  }
  .marker {
    justify-self: center;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    margin-block-start: 0.45rem;
    border-radius: 50%;
    background: var(--cinder-text-muted);
  }
  /* The line runs from under one layer's dot to the next layer's row. */
  .layer:not(:last-child)::before {
    content: '';
    position: absolute;
    inset-inline-start: calc(0.5rem - 0.5px);
    inset-block: 1rem 0;
    inline-size: 1px;
    background: var(--cinder-border-faint);
  }
  .body {
    display: grid;
    gap: var(--cinder-space-2);
    min-inline-size: 0;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-3);
    align-items: center;
  }
  .label {
    font-weight: var(--cinder-font-semibold, 600);
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

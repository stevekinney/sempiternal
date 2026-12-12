<script lang="ts">
  // The payloads a run recorded: its input and result, each activity's input and result and each
  // signal's input, listed with the event that holds them. Choosing one opens it beside the list
  // (in a sheet where the two do not fit), and the choice lives in the address (`?payload=`) so a
  // link lands on it. A payload whose encoding the page can read is shown; one it cannot (an
  // encrypted payload) stays encoded until `Decode with codec` is pressed, which asks the host to
  // decode that one payload with its codec. The browser never holds a codec endpoint or a
  // credential: the host decides whether decoding is offered and who may do it. Reads only.
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    Badge,
    Callout,
    Drawer,
    EmptyState,
    GroupedList,
    GroupedListItem,
    SelectableRow,
    Text,
  } from '@lostgradient/cinder';
  import { createHistoryResource, getTemporalTransport } from 'temporal-svelte';
  import {
    TemporalOperationError,
    type HistoryEvent,
    type OperationError,
    type WorkflowExecution,
  } from 'sempiternal-web';
  import { payloadOperations } from 'sempiternal-web/codecs';
  import { getRunContext } from '../../components/run/run-reading.svelte.js';
  import ErrorMessage from '../../components/error-message.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { withQuery } from '../../lib/run/identifiers.js';
  import {
    estimatedPayloadRows,
    fieldPathOf,
    recordedPayloadsOf,
    type RecordedPayload,
  } from '../../lib/run/payload-list.js';
  import { historyLengthOf } from '../../lib/run/run-versioning.js';
  import '../../page-layout.css';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import PayloadDetail from './components/payload-detail.svelte';
  import PayloadsLoading from './components/payloads-loading.svelte';
  import {
    attemptOf,
    decodedAttempt,
    sameLocation,
    type Attempt,
  } from './lib/decode.js';

  const run = getRunContext();
  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const reading = $derived(run().reading);
  const data = $derived(reading.result?.data);
  const runState = $derived(run().state);
  const description = $derived(data?.description);

  const execution = $derived<WorkflowExecution>({
    kind: 'workflow-execution',
    connectionId: host().scope.connectionId,
    namespace: host().scope.namespace ?? '',
    workflowId: run().workflowId,
    runId: run().runId,
  });

  // The payloads are in the History: it is read to its end (or twenty pages), and not followed.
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
  // that fails stops the reading and is said, and the payloads read so far are listed.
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
  const payloads = $derived(recordedPayloadsOf(events));

  // The address says which payload is open.
  const selectedId = $derived(host().search.get('payload') ?? undefined);
  const choose = (id: string | undefined) => host().setSearch({ payload: id });
  // Where the list and the detail do not fit side by side, choosing a payload opens it in a sheet,
  // as History does. Beside the list the first payload is open; in a sheet nothing is until one is
  // chosen. The page draws these only once the events are read, after hydration.
  const narrow = new MediaQuery('max-width: 899px', false);
  const selected = $derived(
    payloads.find((item) => item.id === selectedId) ??
      (narrow.current ? undefined : payloads[0]),
  );

  const historyHref = $derived(
    resolveLink(host().links, 'run-history', {
      connectionId: execution.connectionId,
      namespace: execution.namespace,
      workflowId: run().workflowId,
      runId: run().runId,
    }),
  );
  const eventHref = (payload: RecordedPayload) =>
    historyHref === undefined
      ? undefined
      : withQuery(historyHref, { event: payload.eventId });

  // `payload.decode` addresses a payload by its event and its place inside it.
  const locatorOf = (payload: RecordedPayload) => ({
    resource: {
      kind: 'history-event' as const,
      connectionId: execution.connectionId,
      namespace: execution.namespace,
      workflowId: execution.workflowId,
      runId: execution.runId,
      eventId: payload.eventId,
    },
    fieldPath: fieldPathOf(payload),
  });

  // Whether the host offers decoding for the payload that is open: `connection.capabilities` says
  // so for that exact call, so a host without the call shows its reason in place of the button.
  const capabilities = createCapabilityResource({
    transport,
    scope: () => host().scope,
    calls: () =>
      selected?.reading.state === 'encoded'
        ? [
            {
              operation: payloadOperations.decode.descriptor.id,
              input: locatorOf(selected),
            },
          ]
        : [],
  });
  $effect(() => capabilities.resource.activate());
  const verdict = $derived(
    capabilities.verdict(payloadOperations.decode.descriptor.id),
  );

  // What decoding has done to each payload so far. The call goes out on the press, once.
  let attempts = $state.raw<Readonly<Record<string, Attempt>>>({});
  // The decode each payload is waiting for. Generations come from one counter that only grows, so a
  // payload of the next run that shares a name with one still decoding never takes its answer.
  const generations = new Map<string, number>();
  let lastGeneration = 0;
  // The page is kept when the address moves to another run's Payloads, and a payload is named by
  // its event and its place, which another run shares: what one run decoded is never shown under
  // another's.
  let shownRun = untrack(() => execution.runId);
  $effect(() => {
    const id = execution.runId;
    untrack(() => {
      if (id === shownRun) return;
      shownRun = id;
      attempts = {};
      generations.clear();
      pagesRead = 0;
    });
  });
  const setAttempt = (id: string, attempt: Attempt | undefined) => {
    const next = { ...attempts };
    if (attempt === undefined) delete next[id];
    else next[id] = attempt;
    attempts = next;
  };
  async function decode(payload: RecordedPayload) {
    if (attempts[payload.id]?.state === 'decoding') return;
    const mine = ++lastGeneration;
    generations.set(payload.id, mine);
    setAttempt(payload.id, { state: 'decoding' });
    try {
      const answer = await transport().execute(
        payloadOperations.decode,
        locatorOf(payload),
      );
      if (generations.get(payload.id) !== mine) return;
      if (!sameLocation(payload, answer.original.fieldPath))
        throw new TemporalOperationError({
          code: 'INTERNAL',
          message: 'The codec answered for a different payload.',
          operationId: payloadOperations.decode.descriptor.id,
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      setAttempt(payload.id, decodedAttempt(answer.decoded));
    } catch (error) {
      if (generations.get(payload.id) !== mine) return;
      const detail: OperationError =
        error instanceof TemporalOperationError
          ? error.detail
          : {
              operationId: payloadOperations.decode.descriptor.id,
              code: 'INTERNAL',
              message: 'The request could not be completed.',
              retry: 'unknown',
              outcome: 'not-dispatched',
            };
      setAttempt(payload.id, attemptOf(detail));
    }
  }
  const stopShowing = (payload: RecordedPayload) => {
    generations.set(payload.id, ++lastGeneration);
    setAttempt(payload.id, undefined);
  };

  // What a row says about its payload besides its name: a payload still encoded. A signal says its
  // kind once, in its title (`Signal approve`), and draws no badge for it. A row
  // with nothing to say passes no badge slot at all, because Cinder draws an empty one a line tall.
  const badgeOf = (item: RecordedPayload) =>
    item.reading.state === 'encoded'
      ? item.reading.encrypted
        ? 'Encrypted'
        : 'Encoded'
      : undefined;
  const count = $derived(
    `${payloads.length} ${payloads.length === 1 ? 'payload' : 'payloads'} in this run`,
  );
  const estimate = $derived(
    estimatedPayloadRows(
      description === undefined ? undefined : historyLengthOf(description),
    ),
  );
  let drawerOpen = $state(true);
  $effect(() => {
    // Opening another payload opens the sheet again.
    void selectedId;
    drawerOpen = true;
  });
  $effect(() => {
    if (!drawerOpen && selectedId !== undefined) {
      untrack(() => choose(undefined));
    }
  });
</script>

{#snippet readNotice()}
  {#if paginationError !== undefined}
    <Callout variant="warning" title="Some History could not be read">
      <ErrorMessage
        message={paginationError.message}
        code={paginationError.code}
      >
        The list holds the payloads of the events read before it.
      </ErrorMessage>
    </Callout>
  {:else if historyTruncated}
    <Text variant="caption">
      The page read the first 10,000 events, so a later payload is not listed.
    </Text>
  {/if}
{/snippet}

{#snippet badge(item: RecordedPayload)}
  <Badge size="sm" variant="warning">{badgeOf(item)}</Badge>
{/snippet}

{#snippet title(item: RecordedPayload)}
  {item.prefix}{#if item.subject}{' '}<code>{item.subject}</code>{/if}
{/snippet}

{#snippet rowTitle(item: RecordedPayload)}{@render title(item)}{/snippet}

<!-- An event that holds several payloads (a call with two arguments) says which one the row is. -->
{#snippet rowEvent(item: RecordedPayload)}
  Event <code>#{item.eventId}</code>{#if item.count > 1}, {item.field ===
    'input'
      ? 'argument'
      : 'value'}
    {item.index + 1} of {item.count}{/if}
{/snippet}

{#snippet detail(item: RecordedPayload, titled: boolean)}
  {#if titled}
    <PayloadDetail
      payload={item}
      attempt={attempts[item.id]}
      {verdict}
      eventHref={eventHref(item)}
      ondecode={() => void decode(item)}
      onhide={() => stopShowing(item)}
    >
      {#snippet heading()}{@render title(item)}{/snippet}
    </PayloadDetail>
  {:else}
    <PayloadDetail
      payload={item}
      attempt={attempts[item.id]}
      {verdict}
      eventHref={eventHref(item)}
      ondecode={() => void decode(item)}
      onhide={() => stopShowing(item)}
    />
  {/if}
{/snippet}

{#if reading.initialError}
  <ReadFailure
    error={reading.initialError}
    heading="The run"
    onretry={() => void reading.refresh().catch(() => undefined)}
  />
{:else if history.read.initialError && historyIndex === undefined}
  <ReadFailure
    error={history.read.initialError}
    heading="The History"
    onretry={() => void history.read.refresh().catch(() => undefined)}
  />
{:else if data === undefined || runState === undefined || !historyDone}
  <PayloadsLoading rows={estimate} />
{:else if payloads.length === 0 && (paginationError !== undefined || historyTruncated)}
  <!-- Nothing was found in what was read, which is not the same as the run having none. -->
  <div class="page-layout" data-run-payloads data-payloads-unread>
    {@render readNotice()}
  </div>
{:else if payloads.length === 0}
  <div class="page-layout" data-run-payloads data-payloads-empty>
    <EmptyState
      title="This run has no payloads"
      description="Inputs and results are recorded as events in the history."
      kind="first-use"
      actions={historyHref === undefined
        ? []
        : [
            {
              label: 'See the history',
              href: historyHref,
              variant: 'secondary',
            },
          ]}
    />
  </div>
{:else}
  <div class="page-layout" data-run-payloads>
    <div data-shape-block="heading">
      <Text variant="h3" as="h2">{count}</Text>
    </div>
    {@render readNotice()}
    <div class="split" data-shape-block="split">
      {#if narrow.current}
        <!-- Where the detail opens in a sheet, each row says it opens something: a chevron. -->
        <GroupedList aria-label={count}>
          {#each payloads as item (item.id)}
            {#if badgeOf(item) === undefined}
              <GroupedListItem
                selected={item.id === selected?.id}
                chevron
                onclick={() => choose(item.id)}
              >
                {#snippet title()}{@render rowTitle(item)}{/snippet}
                {#snippet subtitle()}{@render rowEvent(item)}{/snippet}
              </GroupedListItem>
            {:else}
              <GroupedListItem
                selected={item.id === selected?.id}
                chevron
                onclick={() => choose(item.id)}
              >
                {#snippet title()}{@render rowTitle(item)}{/snippet}
                {#snippet subtitle()}{@render rowEvent(item)}{/snippet}
                {#snippet trailing()}{@render badge(item)}{/snippet}
              </GroupedListItem>
            {/if}
          {/each}
        </GroupedList>
      {:else}
        <nav class="list" aria-label={count}>
          {#each payloads as item (item.id)}
            {#if badgeOf(item) === undefined}
              <SelectableRow
                selected={item.id === selected?.id}
                selectedState="current"
                onclick={() => choose(item.id)}
                density="condensed"
              >
                {#snippet title()}{@render rowTitle(item)}{/snippet}
                {#snippet description()}{@render rowEvent(item)}{/snippet}
              </SelectableRow>
            {:else}
              <SelectableRow
                selected={item.id === selected?.id}
                selectedState="current"
                onclick={() => choose(item.id)}
                density="condensed"
              >
                {#snippet title()}{@render rowTitle(item)}{/snippet}
                {#snippet description()}{@render rowEvent(item)}{/snippet}
                {#snippet meta()}{@render badge(item)}{/snippet}
              </SelectableRow>
            {/if}
          {/each}
        </nav>
        {#if selected !== undefined}
          <section class="detail" aria-labelledby="payload-title">
            {@render detail(selected, true)}
          </section>
        {/if}
      {/if}
    </div>
  </div>

  {#if narrow.current && selected !== undefined}
    {#key selected.id}
      <Drawer
        bind:open={drawerOpen}
        id="payload-detail"
        title={`${selected.prefix}${selected.subject ? ` ${selected.subject}` : ''}`}
        ariaLabelledby="payload-title"
        placement="bottom"
        modal
        size="sm"
        closeIconLabel="Close payload"
      >
        {#snippet header()}
          <h2 id="payload-title" class="title">{@render title(selected)}</h2>
        {/snippet}
        {@render detail(selected, false)}
      </Drawer>
    {/key}
  {/if}
{/if}

<style>
  .split {
    display: grid;
    grid-template-columns: minmax(0, 17rem) minmax(0, 1fr);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .list {
    display: grid;
    gap: var(--cinder-space-1);
  }
  .detail {
    min-inline-size: 0;
  }
  @media (max-width: 899px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  /* The sheet's own title, an identifier-bearing heading the drawer's string title cannot hold. */
  .title {
    margin: 0;
    font-size: var(--cinder-text-lg);
    font-weight: 600;
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

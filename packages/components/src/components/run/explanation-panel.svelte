<script lang="ts">
  // What `workflow.explain` returned for an open run: the pending work it could see and the events
  // it cites. Each state the contract can return has its own words, and nothing here claims more
  // than the observations show. A caveat is said once, by the headline above (see the Now page);
  // this panel states only what is pending, then the page's own chart through `between`, then the
  // last events it cites. Where the observation came from is one caption at the end.
  import type { Snippet } from 'svelte';
  import {
    AttemptsIndicator,
    GroupedList,
    GroupedListItem,
    Link,
    Section,
    Text,
  } from '@lostgradient/cinder';
  import type { HistoryEvent, WorkflowExecution } from 'temporal-web';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { withQuery } from '../../lib/run/identifiers.js';
  import {
    activityNameAt,
    elapsed,
    maximumAttemptsAt,
  } from '../../lib/run/run-derivations.js';
  import {
    eventLabel,
    pendingKindText,
    stateLabel,
  } from '../../lib/run/explanation.js';
  import type {
    AttachedNexus,
    WorkflowExplanation,
  } from '../../lib/run/operations.js';

  let {
    execution,
    explanation,
    events,
    zero,
    nexus,
    between,
  }: {
    execution: WorkflowExecution;
    explanation: WorkflowExplanation;
    /** The History this page has read, which names an Activity by its type. */
    events: readonly HistoryEvent[];
    /** When the run started, in milliseconds since the epoch. */
    zero: number;
    /** What `attached-nexus.describe` said about each pending Nexus operation, by its scheduled Event. */
    nexus: ReadonlyMap<string, AttachedNexus | 'unavailable'>;
    between?: Snippet;
  } = $props();

  const host = getTemporalUiHost();
  const target = $derived({
    connectionId: execution.connectionId,
    namespace: execution.namespace,
    workflowId: execution.workflowId,
    runId: execution.runId,
  });
  const historyHref = $derived(
    resolveLink(host().links, 'run-history', target),
  );
  const eventHref = (eventId: string) =>
    historyHref === undefined
      ? undefined
      : withQuery(historyHref, { event: eventId });
  const queueName = $derived(
    explanation.taskQueue.state === 'observed'
      ? explanation.taskQueue.name
      : undefined,
  );
  const queueHref = $derived(
    queueName === undefined
      ? undefined
      : resolveLink(host().links, 'task-queue', {
          connectionId: execution.connectionId,
          namespace: execution.namespace,
          taskQueue: queueName,
          taskType: 'workflow',
        }),
  );

  const history = $derived(explanation.history);
  // The last three events are enough to see what just happened; the rest is the History tab.
  const cited = $derived(explanation.events.slice(-3));
  const eventSeconds = (event: {
    eventTime?: { seconds?: string; nanos?: number };
  }) =>
    event.eventTime?.seconds === undefined
      ? undefined
      : Number(event.eventTime.seconds) * 1000 +
        Math.floor((event.eventTime.nanos ?? 0) / 1e6) -
        zero;
  const nexusState = (eventId: string | undefined, fallback: string) => {
    const described = eventId === undefined ? undefined : nexus.get(eventId);
    if (described === undefined) return fallback;
    if (described === 'unavailable') return fallback;
    return described.pending?.state ?? fallback;
  };
  const nexusFailure = (eventId: string | undefined) => {
    const described = eventId === undefined ? undefined : nexus.get(eventId);
    return described === undefined || described === 'unavailable'
      ? undefined
      : described.pending?.lastAttemptFailure?.message;
  };
</script>

<div data-shape-block="pending">
  <Section title="What the server reports as pending" level={2}>
    {#if explanation.blocking.state === 'observed-pending-work'}
      <GroupedList>
        {#each explanation.blocking.work as item (`${item.kind}${item.id ?? ''}${item.eventId ?? ''}`)}
          {@const href =
            item.eventId === undefined ? queueHref : eventHref(item.eventId)}
          {@const name =
            item.kind === 'activity'
              ? (activityNameAt(events, item.eventId) ?? item.id)
              : item.id}
          {@const allowed =
            item.kind === 'activity'
              ? maximumAttemptsAt(events, item.eventId)
              : undefined}
          <GroupedListItem {href} titleLines={2}>
            {#snippet title()}{pendingKindText[item.kind]}{#if name}{' '}<code>
                  {name}
                </code>{/if}{/snippet}
            {#snippet subtitle()}
              <span class="facts">
                {#if allowed !== undefined && allowed > 0 && item.attempt}
                  <AttemptsIndicator made={item.attempt} {allowed} />
                {/if}
                <span>
                  {item.kind === 'nexus'
                    ? stateLabel(nexusState(item.eventId, item.state))
                    : stateLabel(item.state)}{item.attempt
                    ? `, attempt ${item.attempt}${allowed ? ` of ${allowed}` : allowed === 0 ? ', retries without limit' : ''}`
                    : ''}
                </span>
                {#if item.eventId}<span class="event-number">
                    Event <code>#{item.eventId}</code>
                  </span>{/if}
              </span>
              {#if item.kind === 'nexus' && nexusFailure(item.eventId)}
                <span class="failure">
                  Last attempt: {nexusFailure(item.eventId)}
                </span>
              {/if}
            {/snippet}
          </GroupedListItem>
        {/each}
      </GroupedList>
    {:else if explanation.blocking.state === 'unknown'}
      <Text as="p">
        Describe lists no pending Workflow Task, Activity, Timer, Child Workflow
        or Nexus operation. The code may be waiting on a Signal, an Update or a
        condition.
        {#if resolveLink(host().links, 'run-messages', target)}
          <Link href={resolveLink(host().links, 'run-messages', target) ?? ''}>
            Ask the run
          </Link>
        {/if}
      </Text>
    {:else if explanation.blocking.state === 'paused'}
      <Text as="p">
        Temporal schedules no new Workflow Tasks while a run is paused, so
        nothing is pending.
        {#if resolveLink(host().links, 'run-actions', target)}
          <Link
            href={withQuery(
              resolveLink(host().links, 'run-actions', target) ?? '',
              { action: 'pause' },
            )}
          >
            Resume it from Actions
          </Link>
        {/if}
      </Text>
    {:else}
      <Text>This run is closed, so nothing is pending.</Text>
    {/if}
  </Section>
</div>

{#if between}{@render between()}{/if}

<!-- The source line belongs to the reading above it: the events it cites and, with none, the work
     it names. One block of the column, so the column keeps its block step and the line sits a
     small step under the list it describes. -->
<!-- With the events it is a section column, so the page's section step reaches the section inside. -->
<div class="reading" class:page-layout-sections={cited.length > 0}>
  {#if cited.length}
    <div data-shape-block="events">
      <Section title="Recent events it cites" level={2}>
        <GroupedList>
          {#each cited as event (event.eventId)}
            <GroupedListItem href={eventHref(event.eventId)}>
              {#snippet lead()}<span class="event-number stacked">
                  <span class="kind">Event</span><code>#{event.eventId}</code>
                </span>{/snippet}
              {#snippet title()}{eventLabel(event.type)}{/snippet}
              {#snippet subtitle()}{eventSeconds(event) === undefined
                  ? ''
                  : `+${elapsed(eventSeconds(event) ?? 0)}`}{/snippet}
            </GroupedListItem>
          {/each}
        </GroupedList>
        {#if historyHref !== undefined}
          <Text as="p" class="more">
            <Link href={historyHref}>View the whole History</Link>
          </Text>
        {/if}
      </Section>
    </div>
  {/if}

  <Text variant="caption" as="p" data-shape-block="source">
    Source: <code>workflow.explain</code> at +{elapsed(
      explanation.workflow.observedAt - zero,
    )}{history.state === 'complete'
      ? `, History read in full (${history.eventCount} events)`
      : history.state === 'partial'
        ? `, History read to Event ${history.lastEventId ?? ''}`
        : ''}. Open Activities come from Describe, because the History records
    an Activity's start only once its attempt ends.
  </Text>
</div>

<style>
  /* The link to the whole History ends the list: 8px under the group and on the page's left edge,
     like the group's own header. Cinder will draw this itself (COR-2765). */
  [data-shape-block='events'] :global(.more) {
    margin-block-start: var(--cinder-space-2);
  }
  /* The source line belongs to the list above it, so it sits a small step under it and not a block
     step, which would read as a block of its own. */
  .reading
    > :global([data-shape-block='events'] + [data-shape-block='source']) {
    margin-block-start: var(--cinder-space-2);
  }
  /* The caption under this line paints over the padding an inline link draws, so on a touch screen the link is a block of its own height (44px). */
  @media (pointer: coarse) {
    :global(.more a.cinder-link:only-child) {
      display: inline-block;
      padding-block: 13px;
    }
    /* The link's own 13px of touch padding already parts it from the list. */
    [data-shape-block='events'] :global(.more) {
      margin-block-start: 0;
    }
  }
  .facts {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .failure {
    display: block;
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* An Event's number carries its kind: "Event #2" in a sentence, and the word over the number in
     the list's lead column. */
  .event-number {
    white-space: nowrap;
  }
  .event-number.stacked {
    display: inline-grid;
    justify-items: start;
  }
  .event-number .kind {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-xs);
    line-height: var(--cinder-leading-snug);
  }
</style>

<script lang="ts">
  // What `workflow.result` returned for a closed run: how it ended and what only the result knows.
  // The header and the headline already say the status and the rail the run, so the facts here are
  // only the closing event, the failure or the result, the retry state, and the run it continued
  // into. With "Follow successor runs" it keeps going through each successor until one is not
  // continued, and says where it stopped.
  import {
    Badge,
    Callout,
    Collapsible,
    DescriptionList,
    Link,
    Spotlight,
    Text,
    Toggle,
  } from '@lostgradient/cinder';
  import type { ReadResource } from 'temporal-svelte';
  import type { WorkflowExecution } from 'temporal-web';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { shortRun, withQuery } from '../../lib/run/identifiers.js';
  import { elapsed } from '../../lib/run/run-derivations.js';
  import {
    resultCarries,
    resultLabels,
    retryStateText,
    type ResultStatus,
  } from '../../lib/run/result-copy.js';
  import ReadFailure from '../read-failure.svelte';
  import StatusBadge from '../status-badge.svelte';
  import type {
    WorkflowDescription,
    WorkflowResult,
  } from '../../lib/run/operations.js';

  let {
    execution,
    description,
    reading,
    follow = $bindable(false),
  }: {
    execution: WorkflowExecution;
    description: WorkflowDescription;
    /** The page reads the result, so the page can hold its loading shape until it has arrived. */
    reading: ReadResource<WorkflowResult>;
    follow?: boolean;
  } = $props();

  const host = getTemporalUiHost();

  const result = $derived(reading.result?.data);
  const target = $derived({
    connectionId: execution.connectionId,
    namespace: execution.namespace,
  });
  const runLink = (
    id: 'run-now' | 'run-history' | 'run-failure' | 'run-payloads',
    run: { workflowId: string; runId: string },
  ) => resolveLink(host().links, id, { ...target, ...run });

  // The time the run took is the description's: its close time less its start time.
  const took = $derived.by(() => {
    const { startTime, closeTime } = description;
    if (startTime === undefined || closeTime === undefined) return undefined;
    const seconds = (time: typeof startTime) =>
      Number(time.seconds) * 1000 + Math.floor(time.nanos / 1e6);
    return Math.max(0, seconds(closeTime) - seconds(startTime));
  });
  const label = $derived(
    result === undefined ? '' : resultLabels[result.status as ResultStatus],
  );
  const headline = $derived(
    `${label}${took === undefined ? '' : ` after ${elapsed(took)}`}`,
  );
  const followed = $derived(
    result !== undefined && result.execution.runId !== execution.runId
      ? result.execution
      : undefined,
  );
  const facts = $derived.by(() => {
    if (result === undefined) return [];
    const own = { workflowId: execution.workflowId, runId: execution.runId };
    const items: { term: string; definition: unknown; href?: string }[] = [];
    const closing = runLink('run-history', own);
    items.push({
      term: 'Closing event',
      definition: `Event ${result.eventId}`,
      ...(closing === undefined
        ? {}
        : { href: withQuery(closing, { event: result.eventId }) }),
    });
    if (result.status === 'failed' && result.failure?.message !== undefined) {
      const failure = runLink('run-failure', own);
      items.push({
        term: 'Failure',
        definition: result.failure.message,
        ...(failure === undefined ? {} : { href: failure }),
      });
    }
    if (result.status === 'terminated' && result.reason !== undefined)
      items.push({ term: 'Reason given', definition: result.reason });
    if (result.status === 'completed') {
      const payloads = runLink('run-payloads', own);
      items.push({
        term: 'Result',
        definition:
          result.result.length === 1
            ? 'One encoded payload'
            : `${result.result.length} encoded payloads`,
        ...(payloads === undefined ? {} : { href: payloads }),
      });
    }
    if ('retryState' in result)
      items.push({
        term: 'Retry state',
        definition: { type: 'code', value: result.retryState },
      });
    if ('nextExecution' in result && result.nextExecution !== undefined) {
      const next = runLink('run-now', result.nextExecution);
      items.push({
        term: 'Continued into',
        definition: { type: 'identifier', value: result.nextExecution.runId },
        ...(next === undefined ? {} : { href: next }),
      });
    }
    return items;
  });
  const retryText = $derived(
    result !== undefined && 'retryState' in result
      ? (retryStateText[result.retryState] ?? retryStateText.unknown)
      : undefined,
  );
  const stoppedHref = $derived(
    followed === undefined ? undefined : runLink('run-now', followed),
  );
</script>

<div class="result" data-closed-result>
  {#if reading.initialError}
    <ReadFailure
      error={reading.initialError}
      heading="The result"
      onretry={() => void reading.refresh().catch(() => undefined)}
    />
  {:else if result !== undefined}
    <Spotlight value={headline} />
    <DescriptionList items={facts as never} />

    {#if description.status === 'continued-as-new' || result.status === 'continued-as-new' || followed !== undefined}
      <Toggle
        id="follow-runs"
        label="Follow successor runs"
        bind:checked={follow}
      />
      {#if follow && followed !== undefined}
        <Callout variant="neutral" title="Followed the chain to its end">
          It stopped at
          {#if stoppedHref !== undefined}<Link href={stoppedHref}>
              run <code>{shortRun(followed.runId)}</code>
            </Link>{:else}run <code>{shortRun(followed.runId)}</code>{/if},
          which ended <StatusBadge word={label} />. That run's result is the
          answer the chain gave.
        </Callout>
      {:else if !follow}
        <Text variant="caption">
          Without following, the result is the run it continued into, and the
          wait ends there.
        </Text>
      {/if}
    {/if}

    <div class="reading">
      <Collapsible trigger="How to read this result">
        <div class="plain">
          <Text as="p">
            The result comes from the recorded close event. It says what closed
            the run, not why it happened.
          </Text>
          <ul>
            {#each Object.entries(resultCarries) as [status, carries] (status)}
              <li><Badge size="sm" monospace>{status}</Badge> {carries}</li>
            {/each}
          </ul>
        </div>
      </Collapsible>
      {#if retryText !== undefined && 'retryState' in result}
        <Collapsible trigger="What each retry state means">
          <ul class="plain">
            {#each Object.entries(retryStateText) as [state, text] (state)}
              <li>
                <Badge
                  size="sm"
                  monospace
                  variant={state === result.retryState ? 'accent' : 'neutral'}
                >
                  {state}
                </Badge>
                {text}
              </li>
            {/each}
          </ul>
        </Collapsible>
      {/if}
    </div>
  {/if}
</div>

<style>
  .result {
    display: grid;
    gap: var(--cinder-space-5);
  }
  .reading {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .plain {
    display: grid;
    gap: var(--cinder-space-3);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--cinder-space-2);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

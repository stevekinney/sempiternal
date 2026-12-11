<script lang="ts">
  // What a message came to. A Query answers on the spot and leaves no event. A Signal or an Update
  // is a pipeline of observations, ending in whether the History records it. An Update the workflow
  // rejects leaves no event anywhere else, so the page says where it is recorded.
  import {
    Callout,
    Link,
    PayloadInspector,
    Steps,
    Text,
    type StepItem,
  } from '@lostgradient/cinder';
  import type { WorkflowExecution } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { localTime } from '../../../lib/time.js';
  import { withQuery } from '../../../lib/run/identifiers.js';
  import type { Result } from '../composer.svelte.js';
  import type { Answer } from '../lib/answer.js';
  import Refusal from './refusal.svelte';

  let {
    result,
    execution,
    workers,
    journalHref,
    historyHref,
  }: {
    result: Result;
    execution: WorkflowExecution;
    workers: 'polling' | 'none' | 'unknown';
    journalHref: string | undefined;
    historyHref: string | undefined;
  } = $props();

  // The kit and Cinder each hold a copy of Svelte's types, so a snippet kept in a value is passed on
  // as the description Cinder's step takes.
  const described = (snippet: unknown) => snippet as StepItem['description'];
  const kindWord = (kind: 'signal' | 'update') =>
    kind === 'signal' ? 'Signal' : 'Update';
</script>

{#snippet answerOf(answer: Answer)}
  {#if answer.state === 'value'}
    <PayloadInspector value={answer.value} label="Answer" initialDepth={2} />
  {:else if answer.state === 'encoded'}
    <Text variant="caption" as="p">
      The answer is encoded as <code>{answer.encoding}</code>, {answer.bytes} bytes,
      and is not shown. A payload is decoded on purpose, from the Payloads tab.
    </Text>
  {:else}
    <Text variant="caption" as="p">The handler answered with no value.</Text>
  {/if}
{/snippet}

<div class="result" aria-live="polite" data-message-result={result.type}>
  {#if result.type === 'querying'}
    <Text variant="caption" as="p">
      Asking <code>{result.name}</code>. A worker runs the workflow's code to
      answer.
    </Text>
  {:else if result.type === 'query'}
    <Text variant="h3" as="h3">Result</Text>
    {@render answerOf(result.answer)}
    <Text variant="caption" as="span">
      <code>{result.name}</code> answered at {localTime(result.at, true)}.
      Queries leave no event in the history.
    </Text>
  {:else if result.type === 'failed'}
    <Callout
      variant="danger"
      title={result.kind === 'receipt'
        ? 'The receipt could not be read, so nothing was sent'
        : result.kind === 'query'
          ? 'The query was not answered'
          : `The ${result.kind} was not accepted`}
    >
      <ErrorMessage message={result.error.message} code={result.error.code}>
        {#if result.error.outcome === 'not-dispatched'}Nothing was sent.{/if}
      </ErrorMessage>
    </Callout>
  {:else if result.type === 'rejected'}
    <Text variant="h3" as="h3">Result</Text>
    {#if result.recorded.state === 'found'}
      <Callout variant="warning" title="The workflow failed this Update">
        It accepted the Update and the Update then failed, so the History
        records it as event <code>#{result.recorded.eventId}</code>, and the
        command journal shows it was sent.
        <code class="error-code">{result.updateId}</code>
      </Callout>
      {#if historyHref !== undefined}
        <Link
          variant="more"
          href={withQuery(historyHref, { event: result.recorded.eventId })}
        >
          See the event in the History
        </Link>
      {/if}
    {:else}
      <Callout variant="warning" title="The workflow rejected this Update">
        {#if result.recorded.state === 'none'}
          A rejected Update leaves no event anywhere else: the History does not
          record it, and only the command journal shows it was sent.
        {:else}
          The History could not be read to say whether it recorded the Update.
          The command journal shows it was sent.
        {/if}
        <code class="error-code">{result.updateId}</code>
      </Callout>
    {/if}
    {#if journalHref !== undefined}
      <Link variant="more" href={journalHref}>
        See it in the command journal
      </Link>
    {/if}
  {:else if result.type === 'refused' || result.type === 'unknown'}
    <Text variant="h3" as="h3">Result</Text>
    <Refusal {result} {execution} {journalHref} {historyHref} />
  {:else}
    {@const stopped = result.observation.state === 'not-seen'}
    {@const unavailable = result.observation.state === 'unavailable'}
    {@const seen = result.observation.state === 'seen'}
    {@const idle = result.stage === 'sending'}
    <Text variant="h3" as="h3">Result</Text>
    {#snippet preflight()}
      {#if result.checked === 'manifest'}
        {kindWord(result.kind)} allowed, arguments matched the project manifest
      {:else if result.checked === 'raw-skipped'}
        Validation skipped: sent as raw JSON with encoding <code>wire</code>
      {:else if result.checked === 'metadata'}
        Name found in Worker metadata; arguments not checked
      {:else}
        Not checked: no manifest or metadata names this handler
      {/if}
    {/snippet}
    {#snippet dispatched()}
      {#if result.kind === 'signal'}
        With request ID <code>{result.requestId}</code>
      {:else if result.receipt === 'accepted' || result.receipt === 'prepared'}
        With Update ID <code>{result.updateId}</code>, after the host journaled
        it
      {:else}
        With Update ID <code>{result.updateId}</code>
      {/if}
    {/snippet}
    {#snippet accepted()}
      {#if result.stage === 'admitted'}
        Admitted by the server; the workflow has not accepted it yet
      {:else if result.kind === 'update' && result.receipt === 'accepted'}
        The host then marked its receipt accepted
      {:else if result.kind === 'update' && result.receipt === 'prepared'}
        The host's receipt is still marked prepared
      {:else if result.kind === 'update' && result.receipt === 'none-found'}
        The host holds no receipt for it
      {/if}
    {/snippet}
    {#snippet verified()}
      {#if result.observation.state === 'seen'}
        Event <code>#{result.observation.eventId}</code> records it{#if workers === 'none'}.
          No worker is polling, so the workflow has not reacted yet{/if}
      {/if}
    {/snippet}
    {@const base = [
      {
        id: 'preflight',
        label: 'Preflight',
        description: described(preflight),
        done: true,
      },
      {
        id: 'dispatch',
        label: 'Dispatched',
        description: described(dispatched),
        done: !idle,
      },
      {
        id: 'accepted',
        label: 'Accepted by the server',
        description: described(accepted),
        done: result.stage === 'accepted' || result.stage === 'completed',
      },
    ]}
    <Steps
      steps={stopped || unavailable
        ? base
        : [
            ...base,
            {
              id: 'verify',
              label:
                workers === 'none' ? 'Recorded in history' : 'Seen in history',
              description: described(verified),
              done: seen,
            },
          ]}
      variant="status"
      orientation="vertical"
      label="Message progress"
    />
    {#if stopped}
      <Text variant="caption" as="p">
        The History does not show it yet. The page stopped looking after a few
        seconds.
        {#if historyHref !== undefined}
          <Link href={historyHref} underline="always">Look in the History</Link>
        {/if}
      </Text>
    {:else if unavailable}
      <Text variant="caption" as="p">
        The History could not be read to look for it.
      </Text>
    {/if}
    {#if result.outcome?.state === 'completed'}
      {@render answerOf(result.outcome.answer)}
    {/if}
    {#if result.kind === 'update' && result.receipt === 'not-yours'}
      <Text variant="caption" as="p">
        This host keeps its receipts for another caller, so only this app
        records it.
      </Text>
    {/if}
    {#if result.kind === 'update' && result.receipt === 'not-configured'}
      <Text variant="caption" as="p">
        Receipts are not configured here, so only this app records it. Whoever
        runs the host sets <code>--receipt-directory</code> to keep one for each Update.
      </Text>
    {/if}
    <div class="links">
      {#if seen && historyHref !== undefined && result.observation.state === 'seen'}
        <Link
          variant="more"
          href={withQuery(historyHref, { event: result.observation.eventId })}
        >
          See the event in the History
        </Link>
      {/if}
      {#if journalHref !== undefined}
        <Link variant="more" href={journalHref}>
          See it in the command journal
        </Link>
      {/if}
    </div>
  {/if}
</div>

<style>
  .result {
    display: grid;
    gap: var(--cinder-space-3);
    inline-size: 100%;
    padding-block-start: var(--cinder-space-2);
  }
  /* Each link is a finger tall under a touch and its hit area reaches past its face, so the links are
     stacked with room for both. */
  .links {
    display: grid;
    gap: var(--cinder-space-7);
    justify-items: start;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
</style>

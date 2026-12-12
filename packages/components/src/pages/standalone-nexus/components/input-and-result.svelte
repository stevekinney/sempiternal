<script lang="ts">
  // The operation's input beside its result, so what went in and what came out read together; they
  // stack when narrow. PayloadInspector draws an empty value as a bare line, so a result that is
  // not in yet gets a card of the same shape. The result comes only from
  // `standalone-nexus.result`, so the placeholder holds until that read resolves.
  import { Badge, Button, PayloadInspector } from '@lostgradient/cinder';
  import type { WirePayload } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { viewPayloads, type PayloadView } from '../lib/payload-view.js';
  import type { ResultState } from '../resources/result-poll.svelte.js';

  let {
    input,
    result,
    pending,
    closedWord = 'Failed',
    onretry,
  }: {
    input: WirePayload | undefined;
    result: ResultState;
    /** What the placeholder says while the result is not in. */
    pending: string;
    /** How the run closed without a result, as the status word: Failed, Canceled, Terminated or Timed out. */
    closedWord?: string;
    onretry: () => void;
  } = $props();

  const inputView = $derived(viewPayloads(input === undefined ? [] : [input]));
  const resultView = $derived<PayloadView | undefined>(
    result.phase === 'completed' && result.result.outcome.type === 'success'
      ? viewPayloads(result.result.outcome.payloads)
      : undefined,
  );
  const failure = $derived(
    result.phase === 'completed' && result.result.outcome.type === 'failure'
      ? result.result.outcome.failure
      : undefined,
  );
</script>

{#snippet encoded(
  label: string,
  view: Extract<PayloadView, { state: 'encoded' }>,
)}
  <section class="card" aria-label={label}>
    <header>
      <strong>{label}</strong>
      <Badge size="sm" variant="neutral">Encoded</Badge>
    </header>
    <p>
      Kept encoded as <code>{view.encoding}</code>, {view.bytes}
      {view.bytes === 1 ? 'byte' : 'bytes'}. This page reads plain text and JSON
      only.
    </p>
  </section>
{/snippet}

<div class="io">
  {#if inputView.state === 'encoded'}
    {@render encoded('Input', inputView)}
  {:else}
    <PayloadInspector
      label="Input"
      value={inputView.state === 'value' ? inputView.value : undefined}
      emptyLabel="No input"
    />
  {/if}

  {#if resultView?.state === 'encoded'}
    {@render encoded('Result', resultView)}
  {:else if resultView?.state === 'value'}
    <PayloadInspector label="Result" value={resultView.value} />
  {:else if resultView?.state === 'none'}
    <PayloadInspector label="Result" value={undefined} emptyLabel="No result" />
  {:else if failure !== undefined}
    <section class="card" aria-label="Result">
      <header>
        <strong>Result</strong>
        <Badge
          size="sm"
          variant={closedWord === 'Failed'
            ? 'danger'
            : closedWord === 'Timed out'
              ? 'warning'
              : 'neutral'}
        >
          {closedWord}
        </Badge>
      </header>
      <p data-server-text={failure.message === undefined ? undefined : ''}>
        {failure.message ?? 'The operation failed without a message.'}
      </p>
    </section>
  {:else if result.phase === 'failed'}
    <section class="card" aria-label="Result" data-result="unread">
      <header>
        <strong>Result</strong>
        <Badge size="sm" variant="warning">Not read</Badge>
      </header>
      <p>
        <ErrorMessage message={result.error.message} code={result.error.code} />
      </p>
      <div class="again">
        <Button
          variant="secondary"
          size="sm"
          label="Read the result again"
          onclick={onretry}
        />
      </div>
    </section>
  {:else}
    <section class="card" aria-label="Result" data-result="pending">
      <header>
        <strong>Result</strong>
        <Badge size="sm" variant="warning">Not yet</Badge>
      </header>
      <p>{pending}</p>
    </section>
  {/if}
</div>

<style>
  .io {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: var(--cinder-space-4);
    align-items: start;
  }
  .card {
    border: 1px solid var(--cinder-border-muted);
    border-radius: var(--cinder-radius-lg);
    background: var(--cinder-surface);
  }
  .card header {
    display: flex;
    gap: var(--cinder-space-2);
    align-items: center;
    padding: var(--cinder-space-2) var(--cinder-space-3);
    border-block-end: 1px solid var(--cinder-border-muted);
    font-size: var(--cinder-text-sm);
    min-block-size: 2.75rem;
  }
  .card p {
    margin: 0;
    padding: var(--cinder-space-3);
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
    /* A paragraph's default 'pretty' wrapping breaks a short sentence early to avoid a short last
       line, which stops it well before the card's edge, so the card is filled line by line. */
    text-wrap: wrap;
  }
  .again {
    padding: 0 var(--cinder-space-3) var(--cinder-space-3);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

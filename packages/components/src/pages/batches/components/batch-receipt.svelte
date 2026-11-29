<script lang="ts">
  // The write receipt for one batch job, where the write is: inside the start and stop reviews and
  // on the batch's own page. It says what the host's receipt store holds, from
  // `receipt.inspect-write`, and when a repeat would be refused it lets the person inspect the
  // receipt and compare it with what Temporal shows (`receipt.reconcile`). The host's record is
  // not Temporal's, said once in the result. Neither read sends the write again.
  import { Badge, Button, Callout, Text } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { TemporalOperationError } from 'temporal-web';
  import { untrack } from 'svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { hostEnables } from '../../../lib/capability.js';
  import {
    digestNote,
    writeReceiptCopy,
  } from '../../command-journal/journal-model.js';
  import { inspectWrite, reconcileWrite } from '../operations.js';
  import { handledText, describedBatch } from '../lib/batch-facts.js';

  let {
    jobId,
    namespace,
    writeKind,
    context,
  }: {
    jobId: string;
    namespace: string;
    writeKind: 'start' | 'stop';
    /** In a review the write is about to be sent, so an existing receipt is a refusal; on the page it is a record. */
    context: 'review' | 'page';
  } = $props();

  const transport = getTemporalTransport();
  const operation = $derived(`batch.${writeKind}` as const);

  type Held =
    | { state: 'loading' }
    | { state: 'prepared' | 'accepted' | 'none-found' }
    | { state: 'not-configured' | 'not-yours' }
    | { state: 'failed'; code: string; message: string };
  let held = $state.raw<Held>({ state: 'loading' });
  let inspected = $state(false);
  let reconciled = $state.raw<
    | { state: 'reading' }
    | { state: 'read'; text: string }
    | { state: 'failed'; code: string; message: string }
    | undefined
  >();

  const noReceiptStore = ['INVALID_INPUT', 'UNSUPPORTED'];
  $effect(() => {
    void jobId;
    void operation;
    inspected = false;
    reconciled = undefined;
    const controller = new AbortController();
    untrack(() => {
      held = { state: 'loading' };
      transport()
        .execute(
          inspectWrite,
          { receipt: { operation, namespace, jobId } },
          { signal: controller.signal },
        )
        .then((reading) => {
          held =
            reading.state === 'not-found'
              ? { state: 'none-found' }
              : { state: reading.state };
        })
        .catch((cause) => {
          if (controller.signal.aborted) return;
          if (cause instanceof TemporalOperationError) {
            if (noReceiptStore.includes(cause.detail.code))
              held = { state: 'not-configured' };
            else if (cause.detail.code === 'FORBIDDEN')
              held = { state: 'not-yours' };
            else
              held = {
                state: 'failed',
                code: cause.detail.code,
                message: cause.detail.message,
              };
          } else {
            held = {
              state: 'failed',
              code: 'INTERNAL',
              message: 'The receipt could not be inspected.',
            };
          }
        });
    });
    return () => controller.abort();
  });

  async function reconcile() {
    reconciled = { state: 'reading' };
    try {
      const reading = await transport().execute(reconcileWrite, {
        receipt: { operation, namespace, jobId },
      });
      if (reading.state === 'observed-batch') {
        const batch = describedBatch(reading.batch);
        reconciled = {
          state: 'read',
          text: `Temporal shows batch ${jobId} ${batch.state.toLowerCase()}, ${handledText(batch.progress)} handled${batch.progress.failed > 0 ? ` and ${batch.progress.failed} failed` : ''}. This does not prove that this request caused it.`,
        };
      } else {
        reconciled = {
          state: 'read',
          text: `Temporal shows no batch ${jobId} yet. That fits a write that never arrived, and it fits one still in flight; it does not say which. This does not prove that this request caused it.`,
        };
      }
    } catch (cause) {
      reconciled =
        cause instanceof TemporalOperationError
          ? {
              state: 'failed',
              code: cause.detail.code,
              message: cause.detail.message,
            }
          : {
              state: 'failed',
              code: 'INTERNAL',
              message: 'Temporal could not be asked.',
            };
    }
  }

  const recorded = $derived(
    held.state === 'prepared' || held.state === 'accepted',
  );
</script>

<div class="receipt" data-batch-receipt={held.state}>
  {#if held.state === 'loading'}
    <Text variant="caption" as="p" role="status">
      Reading the host's receipt for <code>{jobId}</code>.
    </Text>
  {:else if held.state === 'not-configured'}
    <Text variant="caption" as="p">
      This host keeps no write receipts, so nothing local stops a repeated
      request. {hostEnables('batch.start')}
    </Text>
  {:else if held.state === 'not-yours'}
    <Text variant="caption" as="p">
      The host's receipt store belongs to another caller, so it holds none for
      this one.
    </Text>
  {:else if held.state === 'failed'}
    <Text variant="caption" as="p">
      <ErrorMessage message={held.message} code={held.code}>
        The receipt could not be inspected.
      </ErrorMessage>
    </Text>
  {:else if held.state === 'none-found'}
    <Text variant="caption" as="p">
      No receipt is held for <code>{jobId}</code>.
      {#if context === 'review'}Applying journals the {writeKind} before it is sent.{/if}
    </Text>
  {:else if context === 'review'}
    <Callout variant="warning" title="A receipt for this write already exists">
      The host refuses to send it again until you reconcile. Outcome: unknown.
      Retry: reconcile first.
      <code class="error-code">UNKNOWN_OUTCOME</code>
    </Callout>
  {:else}
    <Text variant="caption" as="p">
      The host holds a receipt for the {writeKind} of <code>{jobId}</code>.
    </Text>
  {/if}

  {#if recorded}
    <div class="checks">
      <Button
        variant="secondary"
        size="sm"
        label="Inspect"
        aria-label="Inspect the local receipt"
        onclick={() => (inspected = true)}
      />
      <Button
        variant="secondary"
        size="sm"
        label="Check what Temporal shows"
        onclick={() => void reconcile()}
      />
    </div>
    {#if inspected && (held.state === 'accepted' || held.state === 'prepared')}
      <Text as="p">
        <Badge
          size="sm"
          variant={held.state === 'accepted' ? 'success' : 'warning'}
        >
          {writeReceiptCopy[held.state].label}
        </Badge>
        {writeReceiptCopy[held.state].body}
        {digestNote}
      </Text>
    {/if}
    {#if reconciled?.state === 'read'}
      <Text as="p">{reconciled.text}</Text>
    {:else if reconciled?.state === 'failed'}
      <Text variant="caption" as="p">
        <ErrorMessage message={reconciled.message} code={reconciled.code}>
          Temporal could not be asked.
        </ErrorMessage>
      </Text>
    {:else if reconciled?.state === 'reading'}
      <Text variant="caption" as="p" role="status">
        Asking Temporal what it shows.
      </Text>
    {/if}
  {/if}
</div>

<style>
  .receipt {
    display: grid;
    gap: var(--cinder-space-3);
    max-inline-size: 44rem;
  }
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  @media (pointer: coarse) {
    .checks {
      row-gap: var(--cinder-space-5);
    }
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
</style>

<script lang="ts">
  // A write the page did not send, or could not confirm. Neither case offers a retry: a repeat is
  // refused until it is reconciled. The two reads that follow it up change nothing: `receipt.inspect-write`
  // shows what the host recorded before it sent, and `receipt.reconcile` shows what Temporal shows now.
  import {
    Button,
    Callout,
    DescriptionList,
    Link,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    TemporalOperationError,
    type OperationError,
    type WorkflowExecution,
  } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { localTime } from '../../../lib/time.js';
  import { shortRunInline } from '../../../lib/run/identifiers.js';
  import {
    digestNote,
    writeReceiptCopy,
  } from '../../command-journal/journal-model.js';
  import type { Result } from '../composer.svelte.js';
  import { inspectWrite, reconcileWrite } from '../operations.js';

  let {
    result,
    execution,
    journalHref,
    historyHref,
  }: {
    result: Extract<Result, { type: 'refused' | 'unknown' }>;
    execution: WorkflowExecution;
    journalHref: string | undefined;
    historyHref: string | undefined;
  } = $props();

  const transport = getTemporalTransport();
  const updateId = $derived(result.updateId);

  type Reading<Value> =
    | { state: 'idle' }
    | { state: 'reading' }
    | { state: 'read'; value: Value }
    | { state: 'failed'; code: string; message: string };
  let inspection = $state.raw<
    Reading<{
      state: 'prepared' | 'accepted' | 'not-found';
      observedAt?: number;
    }>
  >({ state: 'idle' });
  let reconciliation = $state.raw<Reading<{ shows: string; meaning: string }>>({
    state: 'idle',
  });

  const failure = (error: unknown) => {
    const detail: Pick<OperationError, 'code' | 'message'> =
      error instanceof TemporalOperationError
        ? error.detail
        : { code: 'INTERNAL', message: 'The request could not be completed.' };
    return { state: 'failed' as const, ...detail };
  };

  async function inspect() {
    if (updateId === undefined) return;
    inspection = { state: 'reading' };
    try {
      const reading = await transport().execute(inspectWrite, {
        receipt: { operation: 'workflow.update', execution, updateId },
      });
      inspection = {
        state: 'read',
        value:
          reading.state === 'not-found'
            ? { state: 'not-found' }
            : { state: reading.state, observedAt: reading.observedAt },
      };
    } catch (error) {
      inspection = failure(error);
    }
  }

  async function reconcile() {
    if (updateId === undefined) return;
    reconciliation = { state: 'reading' };
    try {
      const reading = await transport().execute(reconcileWrite, {
        receipt: { operation: 'workflow.update', execution, updateId },
      });
      reconciliation = {
        state: 'read',
        value:
          reading.state === 'observed-update'
            ? {
                shows: `The Update is ${reading.update.stage}`,
                meaning: 'Does not prove the earlier request caused it',
              }
            : {
                shows: 'No such Update on this run yet',
                meaning:
                  'Fits a write that never arrived, and one still in flight',
              },
      };
    } catch (error) {
      reconciliation = failure(error);
    }
  }

  const title = $derived(
    result.type === 'refused'
      ? result.reason === 'conflict'
        ? 'This Update ID is bound to different input'
        : 'This Update was already sent'
      : result.kind === 'update'
        ? 'The server may or may not have received this Update'
        : 'The server may or may not have received this Signal',
  );
</script>

<div
  class="refusal"
  data-message-refusal={result.type === 'refused'
    ? result.reason
    : 'unknown-outcome'}
>
  <Callout variant="warning" {title}>
    {#if result.type === 'refused' && result.reason === 'conflict'}
      Nothing was sent. The ID cannot be reused with this input.
      <code class="error-code">CONFLICT</code>
    {:else if result.type === 'refused'}
      Nothing was sent again. Check what Temporal shows before retrying.
    {:else}
      It is not sent again. What the server shows next does not prove that this
      request caused it.
      {#if result.kind === 'signal'}
        <span data-signal-recorded={result.recorded}>
          {#if result.recorded === 'looking'}
            Checking the History before anything else can be sent.
          {:else if result.recorded === 'seen'}
            The History recorded it, so it was received. A Signal sent now is a
            new one.
          {:else if result.recorded === 'not-seen'}
            The History does not show it after several looks. Sending again
            sends a new Signal.
          {:else if result.recorded === 'unreadable'}
            The History could not be read. Check what Temporal shows, and reload
            this page before sending another Signal.
          {/if}
        </span>
      {/if}
      <code class="error-code">{result.code}</code>
    {/if}
  </Callout>
  {#if updateId !== undefined}
    <Text variant="caption" as="p">
      Update <code>{updateId}</code> on run
      <code>{shortRunInline(execution.runId)}</code>
    </Text>
    <div class="row">
      <Button
        variant="secondary"
        label="Inspect the local receipt"
        onclick={() => void inspect()}
      />
      <Button
        variant="secondary"
        label="Check what Temporal shows"
        onclick={() => void reconcile()}
      />
    </div>
  {:else if historyHref !== undefined}
    <Link variant="more" href={historyHref}>Look for it in the History</Link>
  {/if}
  {#if inspection.state === 'read'}
    {@const copy = writeReceiptCopy[inspection.value.state]}
    <DescriptionList
      stack
      items={[
        { term: 'State', definition: copy.label },
        ...(inspection.value.observedAt === undefined
          ? []
          : [
              {
                term: 'Recorded',
                definition: localTime(inspection.value.observedAt, false),
              },
            ]),
      ]}
    />
    <Text variant="caption" as="p">{copy.body} {digestNote}</Text>
  {:else if inspection.state === 'failed'}
    <Text variant="caption" as="p">
      <ErrorMessage message={inspection.message} code={inspection.code}>
        The receipt could not be inspected.
      </ErrorMessage>
    </Text>
  {/if}
  {#if reconciliation.state === 'read'}
    <DescriptionList
      stack
      items={[
        { term: 'Temporal shows', definition: reconciliation.value.shows },
        { term: 'Meaning', definition: reconciliation.value.meaning },
      ]}
    />
  {:else if reconciliation.state === 'failed'}
    <Text variant="caption" as="p">
      <ErrorMessage message={reconciliation.message} code={reconciliation.code}>
        Temporal could not be asked.
      </ErrorMessage>
    </Text>
  {/if}
  {#if journalHref !== undefined}
    <Link variant="more" href={journalHref}>See it in the command journal</Link>
  {/if}
</div>

<style>
  .refusal {
    display: grid;
    gap: var(--cinder-space-3);
    inline-size: 100%;
  }
  /* Two buttons that wrap onto separate lines keep a finger's room between them: the hit area of
     each reaches past its face. */
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-4) var(--cinder-space-2);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
</style>

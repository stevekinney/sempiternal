<script lang="ts" module>
  import { repeatFromLink, type RepeatExample } from '../sample-operator';
  import { deepLink } from '../state.svelte';
  // What the host's receipt store holds for the job, from `receipt.inspect-write`. The prototype's example control sets it.
  export const receiptExample = $state({ repeat: 'none-found' as RepeatExample, seeded: false });
  export function seedReceipt() {
    if (receiptExample.seeded) return;
    receiptExample.seeded = true;
    receiptExample.repeat = repeatFromLink(deepLink.parameters.repeat);
  }
</script>

<script lang="ts">
  // The write receipt for one batch job, where the write is: inside the start and stop reviews and on the batch's own
  // page. It says what the host holds and, when a repeat would be refused, lets the person inspect it and
  // compare it with what Temporal shows. The host's record is not Temporal's, said once in the result.
  import { Badge, Button, Callout, Text } from '@lostgradient/cinder';
  import { digestNote, hostEnables, repeatErrors, writeReceiptCopy } from '../sample-operator';

  let { jobId, writeKind }: { jobId: string; writeKind: 'start' | 'stop' } = $props();
  seedReceipt();
  let inspected = $state(false);
  let reconciled = $state(false);
  $effect(() => {
    void receiptExample.repeat;
    inspected = false;
    reconciled = false;
  });
  const repeat = $derived(receiptExample.repeat);
  const localState = $derived(repeat === 'prepared' ? 'prepared' : 'accepted');
  const error = $derived(repeat === 'conflict' ? repeatErrors.conflict : repeatErrors.reconcile);
</script>

<div class="receipt">
  {#if repeat === 'not-configured'}
    <Text variant="caption" as="p">This host keeps no write receipts, so nothing local stops a repeated request. {hostEnables('batch.start')}</Text>
  {:else if repeat === 'none-found'}
    <Text variant="caption" as="p">No receipt is held for <code>{jobId}</code>. Applying journals the {writeKind} before it is sent.</Text>
  {:else}
    <Callout variant="warning" title={error.title}>{error.body}{' '}<code class="error-code">{error.code}</code></Callout>
    <div class="checks">
      <Button variant="secondary" size="sm" label="Inspect" aria-label="Inspect the local receipt" onclick={() => (inspected = true)} />
      <Button variant="secondary" size="sm" label="Check what Temporal shows" onclick={() => (reconciled = true)} />
    </div>
    {#if inspected}
      <Text as="p"><Badge size="sm" variant={localState === 'accepted' ? 'success' : 'warning'}>{writeReceiptCopy[localState].label}</Badge> {writeReceiptCopy[localState].body} {digestNote}</Text>
    {/if}
    {#if reconciled}
      <Text as="p">
        {#if localState === 'accepted'}Temporal shows batch <code>{jobId}</code> running, 40 of 60 handled and 1 failed.{:else}Temporal shows no batch <code>{jobId}</code> yet. That fits a write that never arrived, and it fits one still in flight; it does not say which.{/if}
        This does not prove that this request caused it.
      </Text>
    {/if}
  {/if}
</div>

<style>
  .receipt { display: grid; gap: var(--cinder-space-3); max-inline-size: 44rem; }
  .checks { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  code { font-family: var(--cinder-font-mono); }
</style>

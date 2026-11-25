<script lang="ts">
  // A read that failed. A refusal of access renders the capability reason that names whose
  // decision it was, because each kind has its own remedy; anything else renders the failure with
  // a way to read again, which is safe for a read. A thing that is not there is not read again,
  // because a second read cannot find it.
  import { Button, Callout, Text } from '@lostgradient/cinder';
  import type { OperationError } from 'temporal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import type { CapabilityKind } from '../../../lib/capability.js';

  let {
    error,
    heading,
    feature,
    onretry,
  }: {
    error: OperationError;
    /** What was being read, such as `This operation`. */
    heading: string;
    /** The server feature this page needs, named when the server does not enable it. */
    feature: string;
    onretry?: () => void;
  } = $props();

  const kinds: Partial<Record<OperationError['code'], CapabilityKind>> = {
    FORBIDDEN: 'forbidden',
    UNAUTHENTICATED: 'unauthenticated',
    UNSUPPORTED: 'unsupported',
    DISABLED: 'disabled',
    CAPABILITY_UNKNOWN: 'unknown',
  };
  const kind = $derived(kinds[error.code]);
  const gated = $derived(kind === 'unsupported' || kind === 'disabled');
</script>

<div data-read-failure={error.code}>
  {#if kind !== undefined}
    {#if gated}
      <Text variant="caption" as="p">
        {feature} are a separately enabled server feature. A server that has not enabled
        them cannot show this page.
      </Text>
    {/if}
    <CapabilityReason {kind} operation={error.operationId} />
  {:else}
    <Callout variant="warning" title={`${heading} could not be read`}>
      {error.code}. {error.message}
      {#snippet action()}
        {#if onretry !== undefined && error.code !== 'NOT_FOUND'}
          <Button
            variant="secondary"
            size="sm"
            label="Read again"
            onclick={onretry}
          />
        {/if}
      {/snippet}
    </Callout>
  {/if}
</div>

<style>
  [data-read-failure] {
    display: grid;
    gap: var(--cinder-space-2);
  }
  /* A refusal of access takes the width of the other bands on the page, not the reason's own cap. */
  [data-read-failure] :global([data-capability-kind]) {
    max-inline-size: none;
  }
</style>

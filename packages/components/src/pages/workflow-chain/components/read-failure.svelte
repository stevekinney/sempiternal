<script lang="ts">
  // A read that failed. A refusal of access renders the capability reason that names whose
  // decision it was, because each kind has its own remedy; anything else renders the failure with
  // a way to read again, which is safe for a read. A thing that is not there is not read again,
  // because a second read cannot find it.
  import { Button, Callout } from '@lostgradient/cinder';
  import type { OperationError } from 'temporal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import type { CapabilityKind } from '../../../lib/capability.js';

  let {
    error,
    heading,
    onretry,
  }: {
    error: OperationError;
    /** What was being read, such as `Nexus endpoints`. */
    heading: string;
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
</script>

<div data-read-failure={error.code}>
  {#if kind !== undefined}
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
  /* A refusal of access takes the width of the other bands on the page, not the reason's own cap. */
  [data-read-failure] :global([data-capability-kind]) {
    max-inline-size: none;
  }
  /* On a touch screen the button to read again is a 44px target, like the select above it. */
  @media (any-pointer: coarse) {
    [data-read-failure] :global(button) {
      min-block-size: var(--cinder-touch-target-min, 2.75rem);
    }
  }
</style>

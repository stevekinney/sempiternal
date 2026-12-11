<script lang="ts">
  // A read that failed. A refusal of access renders the capability reason that names whose
  // decision it was, because each kind has its own remedy; anything else renders the failure as a
  // sentence with its code after it (in the danger tone, because a read that failed is an error and
  // not a caution), and a way to read again under the message, which is safe for a read. A thing
  // that is not there is not read again, because a second read cannot find it.
  import { Button, Callout } from '@lostgradient/cinder';
  import type { OperationError } from 'sempiternal-web';
  import type { CapabilityKind } from '../lib/capability.js';
  import CapabilityReason from './capability-reason.svelte';
  import ErrorMessage from './error-message.svelte';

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
    <Callout
      variant="danger"
      title={`${heading} could not be read`}
      actionLayout="stacked-start"
    >
      <ErrorMessage message={error.message} code={error.code} />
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

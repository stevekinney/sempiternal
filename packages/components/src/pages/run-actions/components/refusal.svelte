<script lang="ts">
  // A command the host or Temporal turned down with a known outcome, said as a sentence with its
  // code after it. Nothing was changed, so the control it came from is still offered.
  import { Callout } from '@lostgradient/cinder';
  import type { OperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';

  let { error, what }: { error: OperationError; what: string } = $props();
  const consequence = $derived(
    error.outcome === 'not-dispatched'
      ? 'Nothing was sent to Temporal.'
      : `The host reported the outcome ${error.outcome}.`,
  );
</script>

<div data-command-refusal={error.code}>
  <Callout variant="warning" title={`${what} was not accepted`}>
    <ErrorMessage message={error.message} code={error.code}>
      {consequence}
    </ErrorMessage>
  </Callout>
</div>

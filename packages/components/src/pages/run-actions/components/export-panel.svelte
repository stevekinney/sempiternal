<script lang="ts">
  // Export: the History as a file. One export is the full history as JSON, to replay against the
  // workflow's code; the other keeps event types and timing and drops every payload, so it can go in
  // an incident. Each is a read the gateway answers (`history.export` and
  // `history.export-diagnostic`) and the page hands the viewer the answer as a file.
  import { Button, InlineLoading, Text } from '@lostgradient/cinder';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { getActionsModel, type ExportKind } from '../model.svelte.js';

  const model = getActionsModel();
  const exporting = $derived(model.exporting);
  const items: {
    kind: ExportKind;
    title: string;
    text: string;
    label: string;
  }[] = [
    {
      kind: 'replay',
      title: 'For replay',
      text: 'The full history as JSON, to replay against workflow code in a test or in CI.',
      label: 'Export for replay',
    },
    {
      kind: 'redacted',
      title: 'Redacted timeline',
      text: 'Event types and timing with every payload removed, safe to attach to an incident.',
      label: 'Export a redacted timeline',
    },
  ];
</script>

<div class="exports">
  {#each items as item (item.kind)}
    <div class="export" data-export={item.kind}>
      <Text variant="h4" as="h3">{item.title}</Text>
      <Text variant="caption" as="p">{item.text}</Text>
      <div class="state" aria-live="polite">
        {#if item.kind === 'replay' && model.replayHeld !== null}
          <!-- A host without replay metadata cannot export a history for replay; its reason
               stands in for the button. -->
          <CapabilityReason
            kind={model.replayHeld}
            operation="history.export"
            consequence="Nothing is exported."
          />
        {:else if exporting?.kind === item.kind && exporting.state === 'working'}
          <InlineLoading status="active" description="Reading the history" />
        {:else}
          <div>
            <Button
              variant="secondary"
              label={item.label}
              onclick={() => void model.exportNow(item.kind)}
            />
          </div>
        {/if}
        {#if exporting?.kind === item.kind && exporting.state === 'done'}
          <Text variant="caption" as="p">
            Saved <code>{exporting.file.name}</code>, {exporting.file.size}
          </Text>
        {:else if exporting?.kind === item.kind && exporting.state === 'failed'}
          <Text variant="caption" as="p">
            <ErrorMessage
              message="The history could not be read."
              code={exporting.error.code}
            />
          </Text>
        {/if}
      </div>
    </div>
  {/each}
</div>

<style>
  .exports {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: var(--cinder-space-6);
  }
  .export,
  .state {
    display: grid;
    gap: var(--cinder-space-2);
    align-content: start;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

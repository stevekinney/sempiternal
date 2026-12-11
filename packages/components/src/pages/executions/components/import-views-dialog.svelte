<script lang="ts">
  // Copies the views a bundle holds into a namespace (`view.import`). The bundle's checksum is
  // verified first, so a bundle that was edited or truncated is refused without a request. A view
  // the namespace already has is skipped, never replaced.
  import {
    Button,
    Callout,
    DescriptionList,
    Modal,
    Select,
    Text,
    Textarea,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { namespaceOperations, TemporalOperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { createGatedRead } from '../resources/gated-read.svelte.js';
  import { importViews, type ViewBundle } from '../operations.js';
  import {
    bundleText,
    checkBundleText,
    invalidBundleMessage,
  } from '../lib/view-bundle.js';

  let {
    open = $bindable(false),
    commands,
    exported,
    onimported,
  }: {
    open: boolean;
    commands: ReturnType<typeof createCommandOperation>;
    /** The bundle the person just exported, which can be pasted in one press. */
    exported: ViewBundle | undefined;
    onimported: () => void;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  // The namespaces a bundle can be imported into are read when the dialog opens.
  const listing = createGatedRead({
    operation: namespaceOperations.list,
    transport,
    scope: () => host().scope,
    readInput: () => ({ pageSize: 200 }),
    enabled: () => open,
  });
  $effect(() => listing.activate());
  const namespaces = $derived(
    (listing.result?.data.entries ?? []).map(
      (entry) => entry.namespaceInfo.name,
    ),
  );
  let text = $state('');
  let destination = $state('');
  let invalid = $state(false);
  let failure = $state<{ code: string; message: string } | undefined>();
  let result = $state<
    | {
        imported: string[];
        skipped: string[];
        source: string;
        destination: string;
      }
    | undefined
  >();
  let sending = $state(false);

  const current = $derived(host().scope.namespace ?? '');
  const choices = $derived(
    namespaces.includes(current) ? namespaces : [current, ...namespaces],
  );
  $effect(() => {
    if (destination === '' || !choices.includes(destination))
      destination = current;
  });
  $effect(() => {
    void text;
    invalid = false;
    failure = undefined;
    result = undefined;
  });
  $effect(() => {
    if (!open) text = '';
  });

  async function runImport() {
    if (sending) return;
    result = undefined;
    failure = undefined;
    const checked = await checkBundleText(text);
    invalid = !checked.ok;
    if (!checked.ok) return;
    sending = true;
    try {
      const outcome = await commands.run(
        importViews,
        { namespace: destination, bundle: checked.bundle },
        {
          kind: 'namespace',
          connectionId: host().scope.connectionId,
          namespace: destination,
        },
        undefined,
        'Import views',
      );
      result = {
        ...outcome,
        source: checked.bundle.sourceNamespace,
        destination,
      };
      onimported();
    } catch (error) {
      failure =
        error instanceof TemporalOperationError
          ? { code: error.detail.code, message: error.detail.message }
          : {
              code: 'INTERNAL',
              message: 'The request could not be completed.',
            };
    } finally {
      sending = false;
    }
  }
</script>

<Modal
  bind:open
  title="Import views"
  description="Copies the views a bundle holds into a namespace. A view the namespace already has is skipped, never replaced."
>
  <div class="form">
    <Textarea
      id="import-bundle"
      label="Bundle"
      variant="code"
      rows={8}
      bind:value={text}
    />
    <div class="row">
      <Button
        variant="secondary"
        size="sm"
        label="Use the bundle I just exported"
        disabled={exported === undefined}
        onclick={() => exported && (text = bundleText(exported))}
      />
    </div>
    <Select
      id="import-destination"
      label="Import into namespace"
      bind:value={destination}
      options={choices.map((name) => ({ value: name, label: name }))}
    />
    {#if invalid}
      <Callout variant="warning" title={invalidBundleMessage}>
        <ErrorMessage message="Nothing was imported" code="INVALID_INPUT">
          The bundle may be malformed, edited, or too large; this page does not
          say which.
        </ErrorMessage>
      </Callout>
    {/if}
    {#if failure}
      <Callout variant="warning" title="The import was not accepted">
        <ErrorMessage message={failure.message} code={failure.code}>
          Nothing was reported as imported.
        </ErrorMessage>
      </Callout>
    {/if}
    {#if result}
      <Callout
        variant="neutral"
        title={`${result.imported.length} copied, ${result.skipped.length} skipped`}
      >
        Copied views now run against <code>{result.destination}</code>: each
        one's namespace was rewritten from <code>{result.source}</code>.
      </Callout>
      <DescriptionList
        stack
        items={[
          {
            term: 'Copied',
            definition: result.imported.length
              ? { type: 'code', value: result.imported.join(', ') }
              : 'None',
          },
          {
            term: 'Skipped',
            definition: result.skipped.length
              ? { type: 'code', value: result.skipped.join(', ') }
              : 'None',
          },
        ]}
      />
      {#if result.skipped.length > 0}
        <Text variant="caption" as="p">
          A view is skipped when the namespace already has one by that name, or
          the name is a built-in view.
        </Text>
      {/if}
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" label="Close" onclick={() => (open = false)} />
    <Button
      variant="primary"
      label="Import bundle"
      disabled={text.trim() === '' || sending}
      onclick={() => void runImport()}
    />
  {/snippet}
</Modal>

<style>
  /* One column that can shrink: a track sized to its widest content (a checksum, a line of JSON)
     would push the dialog's content past its edge. */
  .form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-4);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  code {
    font-family: var(--cinder-font-mono);
    overflow-wrap: anywhere;
  }
</style>

<script lang="ts">
  // Saves the query in the filter as a named view. A name that does not match the gateway's
  // pattern, or that belongs to a built-in view, is refused here and nothing is sent.
  import {
    Button,
    Callout,
    FormField,
    Input,
    Modal,
    Select,
    Text,
  } from '@lostgradient/cinder';
  import { TemporalOperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { saveView } from '../operations.js';
  import {
    isBuiltInView,
    viewNamePattern,
    viewNameProblem,
    windowChoices,
  } from '../lib/view-model.js';

  let {
    open = $bindable(false),
    query,
    commands,
    onsaved,
  }: {
    open: boolean;
    /** The query in the filter, which is what the view stores. */
    query: string;
    commands: ReturnType<typeof createCommandOperation>;
    onsaved: (name: string) => void;
  } = $props();

  const host = getTemporalUiHost();
  let name = $state('');
  let windowSeconds = $state('');
  let nameError = $state<string | undefined>(undefined);
  let failure = $state<{ code: string; message: string } | undefined>();
  let sending = $state(false);

  $effect(() => {
    if (open) return;
    name = '';
    windowSeconds = '';
    nameError = undefined;
    failure = undefined;
  });

  async function save() {
    if (sending) return;
    if (!viewNamePattern.test(name)) {
      nameError = viewNameProblem;
      return;
    }
    if (isBuiltInView(name)) {
      nameError = `${name} is a built-in view and is read-only`;
      return;
    }
    const namespace = host().scope.namespace ?? '';
    sending = true;
    failure = undefined;
    try {
      await commands.run(
        saveView,
        {
          name,
          preset: { version: 1, criteria: { namespace, query: query.trim() } },
          ...(windowSeconds === ''
            ? {}
            : { sinceSeconds: Number(windowSeconds) }),
        },
        {
          kind: 'namespace',
          connectionId: host().scope.connectionId,
          namespace,
        },
        undefined,
        'Save view',
      );
      open = false;
      onsaved(name);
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
  title="Save this query as a view"
  description="A view is a name, a query and an optional window on Start Time. It is portable: use Export views to seal it into a bundle, and Import views to copy it into another namespace."
>
  <form
    class="form"
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
  >
    <Text variant="caption">Saves <code>{query.trim()}</code></Text>
    <FormField
      id="view-name"
      label="Name"
      error={nameError}
      description="Saving a name that exists replaces that view"
    >
      <Input
        id="view-name"
        bind:value={name}
        placeholder="failed-orders"
        oninput={() => (nameError = undefined)}
      />
    </FormField>
    <Select
      id="view-window"
      label="Window"
      description="A relative window narrows the query to runs that started within it"
      bind:value={windowSeconds}
      options={windowChoices}
    />
    {#if failure}
      <Callout variant="warning" title="The view was not saved">
        <ErrorMessage message={failure.message} code={failure.code} />
      </Callout>
    {/if}
  </form>
  {#snippet footer()}
    <Button variant="ghost" label="Cancel" onclick={() => (open = false)} />
    <Button
      variant="primary"
      label="Save view"
      disabled={sending}
      onclick={() => void save()}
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
  code {
    font-family: var(--cinder-font-mono);
    overflow-wrap: anywhere;
  }
</style>

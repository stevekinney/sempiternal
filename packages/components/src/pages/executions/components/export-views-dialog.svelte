<script lang="ts">
  // Seals custom views into one versioned bundle (`view.export`): at most 100 views and 512 KiB,
  // built-in views left out. What the host answers is what is shown, including its refusal.
  import {
    Button,
    Callout,
    Checkbox,
    CheckboxGroup,
    CodeBlock,
    DescriptionList,
    FormField,
    Input,
    Modal,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { TemporalOperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { exportViews, type ViewBundle } from '../operations.js';
  import {
    bundleBytes,
    bundleText,
    defaultProjectName,
  } from '../lib/view-bundle.js';
  import {
    kibibytes,
    maximumBundleBytes,
    maximumPortableViews,
    viewNamePattern,
    viewNameProblem,
  } from '../lib/view-model.js';

  let {
    open = $bindable(false),
    custom,
    onsealed,
  }: {
    open: boolean;
    /** The names of the custom views, which are the ones that can be exported. */
    custom: string[];
    onsealed: (bundle: ViewBundle) => void;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  let project = $state('');
  let projectError = $state<string | undefined>(undefined);
  let picked = $state<Record<string, boolean>>({});
  let sealed = $state.raw<ViewBundle | undefined>();
  let failure = $state<{ code: string; message: string } | undefined>();
  let sending = $state(false);

  // The bundle is named for the namespace until a person names it.
  $effect(() => {
    if (open && project === '')
      project = defaultProjectName(host().scope.namespace ?? '');
  });
  $effect(() => {
    if (open) return;
    projectError = undefined;
    picked = {};
    sealed = undefined;
    failure = undefined;
  });

  const chosen = $derived(custom.filter((name) => picked[name]));

  async function seal() {
    if (sending) return;
    sealed = undefined;
    failure = undefined;
    if (!viewNamePattern.test(project)) {
      projectError = viewNameProblem;
      return;
    }
    projectError = undefined;
    if (chosen.length > maximumPortableViews) {
      failure = {
        code: 'INVALID_INPUT',
        message: `Choose at most ${maximumPortableViews} views for one bundle.`,
      };
      return;
    }
    sending = true;
    try {
      const bundle = await transport().execute(exportViews, {
        namespace: host().scope.namespace ?? '',
        project,
        ...(chosen.length === 0 ? {} : { names: chosen }),
      });
      sealed = bundle;
      onsealed(bundle);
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
  title="Export views"
  description={`Seals up to ${maximumPortableViews} custom views into one versioned bundle of at most ${maximumBundleBytes / 1024} KiB. Built-in views are not exported.`}
>
  <div class="form">
    <FormField
      id="export-project"
      label="Project name"
      error={projectError}
      description="Names the bundle, not the views"
    >
      <Input
        id="export-project"
        bind:value={project}
        oninput={() => (projectError = undefined)}
      />
    </FormField>
    {#if custom.length > 0}
      <CheckboxGroup
        label="Views to include"
        description={`Leave every box clear to export all ${custom.length} custom ${custom.length === 1 ? 'view' : 'views'}. Each name goes in at most once.`}
      >
        {#each custom as item (item)}
          <Checkbox
            id={`export-${item}`}
            label={item}
            bind:checked={
              () => !!picked[item], (value) => (picked[item] = value)
            }
          />
        {/each}
      </CheckboxGroup>
    {:else}
      <Text variant="caption" as="p">
        There are no custom views in this namespace yet, and built-in views are
        not exported. Pressing Seal bundle shows what the host answers.
      </Text>
    {/if}
    {#if failure}
      <Callout variant="warning" title="The views were not exported">
        <ErrorMessage message={failure.message} code={failure.code}>
          Nothing was exported.
        </ErrorMessage>
      </Callout>
    {/if}
    {#if sealed}
      <DescriptionList
        stack
        items={[
          {
            term: 'Bundle',
            definition: `Version ${sealed.version}, ${sealed.mode}`,
          },
          {
            term: 'Project',
            definition: { type: 'code', value: sealed.project },
          },
          {
            term: 'Source namespace',
            definition: { type: 'code', value: sealed.sourceNamespace },
          },
          {
            term: 'Views',
            definition: `${sealed.views.length} of at most ${maximumPortableViews}`,
          },
          {
            term: 'Size',
            definition: `${kibibytes(bundleBytes(sealed))} KiB of ${maximumBundleBytes / 1024} KiB`,
          },
          {
            term: 'Checksum',
            definition: { type: 'code', value: sealed.sha256 },
          },
        ]}
      />
      <CodeBlock code={bundleText(sealed)} language="json" />
      <Text variant="caption" as="p">
        The checksum covers the contents. Any change to them makes import refuse
        the bundle.
      </Text>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" label="Close" onclick={() => (open = false)} />
    <Button
      variant="primary"
      label="Seal bundle"
      disabled={sending}
      onclick={() => void seal()}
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
</style>

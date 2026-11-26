<script lang="ts">
  // Saved views: named, portable Visibility queries kept in the host's views directory. Choosing
  // one runs it (`view.run`). Two built-in views are read-only; any other can be saved over or
  // deleted. A host with no views directory has none of this, and the page says what enables it.
  import {
    Badge,
    Button,
    Callout,
    InlineConfirm,
    Select,
    Text,
    Toggle,
  } from '@lostgradient/cinder';
  import { TemporalOperationError, type OperationError } from 'temporal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { localTime } from '../../../lib/time.js';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { deleteView, type ViewBundle } from '../operations.js';
  import type { createSavedViews } from '../resources/saved-views.svelte.js';
  import { enrichmentMaximum } from '../resources/view-run.svelte.js';
  import { isBuiltInView, windowText } from '../lib/view-model.js';
  import ExportViewsDialog from './export-views-dialog.svelte';
  import ImportViewsDialog from './import-views-dialog.svelte';
  import SaveViewDialog from './save-view-dialog.svelte';

  let {
    views,
    commands,
    active,
    query,
    enrich,
    run,
    onchoose,
    onenrich,
    onremoved,
  }: {
    views: ReturnType<typeof createSavedViews>;
    commands: ReturnType<typeof createCommandOperation>;
    /** The view the address names, if any. */
    active: string | undefined;
    /** The query in the filter, which Save as view stores. */
    query: string;
    enrich: boolean;
    /** What the run of the active view reported. */
    run: {
      sinceSeconds: number | undefined;
      effectiveQuery: string | undefined;
      asOf: number | undefined;
    };
    onchoose: (name: string | undefined) => void;
    onenrich: (next: boolean) => void;
    onremoved: () => void;
  } = $props();

  const host = getTemporalUiHost();
  let saving = $state(false);
  let exporting = $state(false);
  let importing = $state(false);
  let confirmDelete = $state(false);
  let notice = $state<
    { verb: string; name: string; rest?: string } | undefined
  >();
  let deleteFailure = $state<OperationError | undefined>();
  let exported = $state.raw<ViewBundle | undefined>();

  const names = $derived(views.names.result?.data.names ?? []);
  const options = $derived([
    { value: '', label: 'No view, my own query' },
    ...(active !== undefined && !names.includes(active)
      ? [{ value: active, label: active }]
      : []),
    ...names.map((name) => ({
      value: name,
      label: `${name}${isBuiltInView(name) ? ', built in' : ''}`,
    })),
  ]);
  const custom = $derived(names.filter((name) => !isBuiltInView(name)));
  const builtIn = $derived(active !== undefined && isBuiltInView(active));

  function choose(next: string) {
    confirmDelete = false;
    deleteFailure = undefined;
    notice = undefined;
    onchoose(next === '' ? undefined : next);
  }

  async function remove() {
    if (active === undefined) return;
    const name = active;
    deleteFailure = undefined;
    const namespace = host().scope.namespace ?? '';
    try {
      await commands.run(
        deleteView,
        { namespace, name },
        {
          kind: 'namespace',
          connectionId: host().scope.connectionId,
          namespace,
        },
        undefined,
        'Delete view',
      );
      notice = { verb: 'Deleted', name };
      onremoved();
    } catch (error) {
      deleteFailure =
        error instanceof TemporalOperationError
          ? error.detail
          : {
              code: 'INTERNAL',
              operationId: deleteView.descriptor.id,
              message: 'The request could not be completed.',
              retry: 'unknown',
              outcome: 'not-dispatched',
            };
    }
  }
</script>

<section class="views" aria-label="Saved views">
  {#if views.notConfigured()}
    <Callout variant="neutral" title="Saved views are not configured here">
      Views live in a directory the host shares between the CLI and MCP. Start
      both with
      <code class="flag">--views-directory PATH</code> to list, save, run, delete,
      export and import them. Until then, the filter below works as usual.
    </Callout>
  {:else if views.held()}
    {@const kind = views.kind()}
    {#if kind}<CapabilityReason {kind} operation="view.list" />{/if}
  {:else if views.pending}
    <StateGate
      state="loading"
      noun="saved views"
      shape={{ kind: 'blocks', blocks: [{ height: [56, 56], lines: 1 }] }}
    />
  {:else if views.names.initialError}
    <Callout variant="warning" title="Saved views could not be listed">
      <ErrorMessage
        message={views.names.initialError.message}
        code={views.names.initialError.code}
      />
    </Callout>
  {:else}
    <div class="row">
      <Select
        id="view-select"
        label="View"
        size="sm"
        value={active ?? ''}
        onValueChange={choose}
        {options}
      />
      <Button
        variant="secondary"
        size="sm"
        label="Save as view"
        disabled={query.trim() === ''}
        onclick={() => (saving = true)}
      />
      <Button
        variant="ghost"
        size="sm"
        label="Export views"
        onclick={() => (exporting = true)}
      />
      <Button
        variant="ghost"
        size="sm"
        label="Import views"
        onclick={() => (importing = true)}
      />
      {#if active !== undefined && !builtIn}
        <Button
          variant="ghost"
          size="sm"
          label="Delete view"
          onclick={() => (confirmDelete = true)}
        />
      {/if}
    </div>
    <InlineConfirm
      prompt={`Delete the view ${active ?? ''}? Its query is not deleted.`}
      confirmLabel="Delete view"
      bind:open={confirmDelete}
      destructive
      onConfirm={() => void remove()}
    />
    {#if deleteFailure}
      <Callout variant="warning" title="The view was not deleted">
        <ErrorMessage
          message={deleteFailure.message}
          code={deleteFailure.code}
        />
      </Callout>
    {/if}
    {#if active !== undefined}
      <div class="detail">
        <div class="badges">
          <Badge size="sm" monospace>{active}</Badge>
          {#if builtIn}<Badge size="sm">Built in, read-only</Badge>{/if}
          {#if run.effectiveQuery !== undefined}
            <Badge size="sm">{windowText(run.sinceSeconds)}</Badge>
          {/if}
        </div>
        {#if run.effectiveQuery !== undefined && run.asOf !== undefined}
          <Text variant="caption">
            View <code>{active}</code> runs <code>{run.effectiveQuery}</code>,
            as of
            {localTime(run.asOf, true)}. A next page must send the same as-of
            time, so a view that moves with the clock does not shift under a
            continuation.
          </Text>
        {/if}
      </div>
    {/if}
    <div class="enrich">
      <Toggle
        id="view-enrichment"
        label="Add exact-Run details to each page of rows"
        checked={enrich}
        onValueChange={onenrich}
        disabled={active === undefined}
      />
      <Text variant="caption" as="p">
        {#if active === undefined}
          Details come from running a saved view, so choose one first. A query
          you type yourself has no enrichment.
        {:else}
          The view run also describes the first {enrichmentMaximum} rows of each page,
          one exact Run at a time, so a row can be unavailable or not authorized on
          its own. The page of rows and its continuation are the same with or without
          it.
        {/if}
      </Text>
    </div>
    {#if active === undefined && notice}
      <Text variant="caption" as="span">
        {notice.verb} view <code>{notice.name}</code>.{notice.rest ?? ''}
      </Text>
    {:else if active === undefined}
      <Text variant="caption">
        Choose a view to run its query here, or save the query below under a
        name.
      </Text>
    {/if}
  {/if}
</section>

<SaveViewDialog
  bind:open={saving}
  {query}
  {commands}
  onsaved={(name) => {
    notice = {
      verb: 'Saved',
      name,
      rest: ' Anyone using the same views directory can run it.',
    };
    onchoose(name);
  }}
/>
<ExportViewsDialog
  bind:open={exporting}
  {custom}
  onsealed={(bundle) => (exported = bundle)}
/>
<ImportViewsDialog
  bind:open={importing}
  {commands}
  {exported}
  onimported={() => void views.names.refresh().catch(() => undefined)}
/>

<style>
  .views {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: end;
  }
  .detail {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  .enrich {
    display: grid;
    gap: var(--cinder-space-1);
  }
  code {
    font-family: var(--cinder-font-mono);
    overflow-wrap: anywhere;
  }
  /* A command-line flag is read whole, so it never breaks at its dashes. */
  code.flag {
    white-space: nowrap;
  }
</style>

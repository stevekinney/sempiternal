<script lang="ts">
  // Saved views and what belongs to the rows of a view, in the page header: a Views menu (the views
  // themselves, save and delete) and a More menu (exact-Run details, export and import). Named,
  // portable Visibility queries live in the host's views directory. Two built-in views are
  // read-only; any other can be saved over or deleted. A host with no views directory has none of
  // this, and the menu says what enables it. Choosing a view runs it (`view.run`).
  import { Button, Dropdown, Modal, Text, Tooltip } from '@lostgradient/cinder';
  import { TemporalOperationError, type OperationError } from 'sempiternal-web';
  import { capabilityCopy } from '../../../lib/capability.js';
  import { getTemporalUiHost } from '../../../host/context.js';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { deleteView, type ViewBundle } from '../operations.js';
  import type { createSavedViews } from '../resources/saved-views.svelte.js';
  import { isBuiltInView, viewTitle } from '../lib/view-model.js';
  import ExportViewsDialog from './export-views-dialog.svelte';
  import ImportViewsDialog from './import-views-dialog.svelte';
  import SaveViewDialog from './save-view-dialog.svelte';

  let {
    views,
    commands,
    active,
    query,
    enrich,
    disabled = false,
    onchoose,
    onenrich,
    onremoved,
    onnotice,
    selectAll,
  }: {
    views: ReturnType<typeof createSavedViews>;
    commands: ReturnType<typeof createCommandOperation>;
    /** The view the address names, if any. */
    active: string | undefined;
    /** The query in the filter, which Save current query as view stores. */
    query: string;
    enrich: boolean;
    /** The page is showing something that has no query (activities, Nexus). */
    disabled?: boolean;
    onchoose: (name: string | undefined) => void;
    onenrich: (next: boolean) => void;
    onremoved: () => void;
    /** What a save or a delete did, for the page to say once above the rows. */
    onnotice: (
      notice:
        | { kind: 'done'; verb: string; name: string; rest?: string }
        | { kind: 'failed'; error: OperationError }
        | undefined,
    ) => void;
    /**
     * Selecting every run shown, for the stacked cards of a phone, which have no header row to hold
     * the box. It is a line of the More menu there, so it takes no height above the rows.
     */
    selectAll?:
      { checked: boolean; onchange: (next: boolean) => void } | undefined;
  } = $props();

  const host = getTemporalUiHost();
  let saving = $state(false);
  let exporting = $state(false);
  let importing = $state(false);
  let confirmDelete = $state(false);
  let exported = $state.raw<ViewBundle | undefined>();

  const names = $derived(views.names.result?.data.names ?? []);
  const builtIn = $derived(names.filter((name) => isBuiltInView(name)));
  const saved = $derived(names.filter((name) => !isBuiltInView(name)));
  const unavailable = $derived(views.notConfigured());
  const heldKind = $derived(views.held() ? views.kind() : undefined);
  const listing = $derived(
    !unavailable && heldKind === undefined && !views.pending,
  );
  const activeBuiltIn = $derived(active !== undefined && isBuiltInView(active));
  const unavailableReason = 'Views are not available on this host.';

  function choose(next: string | undefined) {
    onnotice(undefined);
    onchoose(next);
  }

  async function remove() {
    if (active === undefined) return;
    const name = active;
    const namespace = host().scope.namespace ?? '';
    confirmDelete = false;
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
      onnotice({ kind: 'done', verb: 'Deleted', name });
      onremoved();
    } catch (error) {
      onnotice({
        kind: 'failed',
        error:
          error instanceof TemporalOperationError
            ? error.detail
            : {
                code: 'INTERNAL',
                operationId: deleteView.descriptor.id,
                message: 'The request could not be completed.',
                retry: 'unknown',
                outcome: 'not-dispatched',
              },
      });
    }
  }
</script>

{#snippet title(name: string)}
  <Tooltip text={name}><span>{viewTitle(name)}</span></Tooltip>
{/snippet}

<div class="menus">
  <Dropdown id="views-menu">
    <Dropdown.Trigger
      variant="secondary"
      size="sm"
      disabled={disabled || views.pending}
    >
      {active === undefined ? 'Views' : viewTitle(active)}
    </Dropdown.Trigger>
    <Dropdown.Menu style="min-inline-size: 20rem">
      {#if unavailable}
        <Dropdown.Item disabled>
          <span class="stack">
            <span>Views are not available</span>
            <span class="reason">
              Views are kept in a directory the host shares, so start the CLI
              and MCP with one.
            </span>
            <span class="suffix"><code>--views-directory PATH</code></span>
          </span>
        </Dropdown.Item>
      {:else if heldKind !== undefined}
        <Dropdown.Item disabled disabledReason={capabilityCopy[heldKind].title}>
          Views are not available
        </Dropdown.Item>
      {:else if views.names.initialError}
        <Dropdown.Item
          disabled
          disabledReason={`${views.names.initialError.message} ${views.names.initialError.code}`}
        >
          Saved views could not be listed
        </Dropdown.Item>
      {:else}
        <Dropdown.Item
          itemRole="menuitemradio"
          checked={active === undefined}
          onclick={() => choose(undefined)}
        >
          No view
        </Dropdown.Item>
        {#if active !== undefined && !names.includes(active)}
          <Dropdown.Item
            itemRole="menuitemradio"
            checked
            onclick={() => choose(active)}
          >
            {@render title(active)}
          </Dropdown.Item>
        {/if}
        {#if builtIn.length}
          <Dropdown.Group ariaLabelledby="views-built-in">
            <Dropdown.Label id="views-built-in">Built in</Dropdown.Label>
            {#each builtIn as name (name)}
              <Dropdown.Item
                itemRole="menuitemradio"
                checked={active === name}
                onclick={() => choose(name)}
              >
                {@render title(name)}
              </Dropdown.Item>
            {/each}
          </Dropdown.Group>
        {/if}
        {#if saved.length}
          <Dropdown.Group ariaLabelledby="views-saved">
            <Dropdown.Label id="views-saved">Saved</Dropdown.Label>
            {#each saved as name (name)}
              <Dropdown.Item
                itemRole="menuitemradio"
                checked={active === name}
                onclick={() => choose(name)}
              >
                {@render title(name)}
              </Dropdown.Item>
            {/each}
          </Dropdown.Group>
        {/if}
        <!-- Space, not a rule, sets the actions apart from the views above them. -->
        <Dropdown.Group
          label="View actions"
          style="padding-block-start: var(--cinder-space-2)"
        >
          <Dropdown.Item
            inset
            disabled={!query.trim()}
            disabledReason="Add a filter or type a query first"
            onclick={() => (saving = true)}
          >
            Save current query as view…
          </Dropdown.Item>
          {#if active !== undefined && !activeBuiltIn}
            <Dropdown.Item
              inset
              variant="danger"
              onclick={() => (confirmDelete = true)}
            >
              Delete view…
            </Dropdown.Item>
          {/if}
        </Dropdown.Group>
      {/if}
    </Dropdown.Menu>
  </Dropdown>
  <Dropdown id="more-menu" placement="bottom-end">
    <Dropdown.Trigger
      variant="ghost"
      size="sm"
      iconOnly
      caretVisible={false}
      aria-label="More"
      {disabled}
    >
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="currentColor"
        aria-hidden="true"
      >
        <circle cx="5" cy="12" r="1.8" /><circle
          cx="12"
          cy="12"
          r="1.8"
        /><circle cx="19" cy="12" r="1.8" />
      </svg>
    </Dropdown.Trigger>
    <Dropdown.Menu>
      {#if selectAll}
        <Dropdown.Item
          itemRole="menuitemcheckbox"
          checked={selectAll.checked}
          closeOnSelect={false}
          onclick={() => selectAll.onchange(!selectAll.checked)}
        >
          Select all runs shown
        </Dropdown.Item>
      {/if}
      <Dropdown.Item
        itemRole="menuitemcheckbox"
        checked={enrich}
        disabled={active === undefined}
        disabledReason="Choose a view first."
        onclick={() => onenrich(!enrich)}
      >
        Add exact-Run details
      </Dropdown.Item>
      <Dropdown.Item
        inset
        disabled={!listing}
        disabledReason={unavailable
          ? unavailableReason
          : 'Saved views are not ready yet.'}
        onclick={() => (exporting = true)}
      >
        Export views…
      </Dropdown.Item>
      <Dropdown.Item
        inset
        disabled={!listing}
        disabledReason={unavailable
          ? unavailableReason
          : 'Saved views are not ready yet.'}
        onclick={() => (importing = true)}
      >
        Import views…
      </Dropdown.Item>
    </Dropdown.Menu>
  </Dropdown>
</div>

<Modal
  bind:open={confirmDelete}
  title={`Delete the view ${viewTitle(active ?? '')}?`}
  description="Its query is not deleted, only the saved name and window."
>
  {#snippet footer()}
    <Button
      variant="ghost"
      label="Cancel"
      onclick={() => (confirmDelete = false)}
    />
    <Button
      variant="danger"
      label="Delete view"
      onclick={() => void remove()}
    />
  {/snippet}
  <Text variant="caption" as="p">
    The view <code>{active ?? ''}</code> is removed.
  </Text>
</Modal>
<SaveViewDialog
  bind:open={saving}
  {query}
  {commands}
  onsaved={(name) => {
    onnotice({
      kind: 'done',
      verb: 'Saved',
      name,
      rest: ' Anyone using the same views directory can run it.',
    });
    onchoose(name);
  }}
/>
<ExportViewsDialog
  bind:open={exporting}
  custom={saved}
  onsealed={(bundle) => (exported = bundle)}
/>
<ImportViewsDialog
  bind:open={importing}
  {commands}
  {exported}
  onimported={() => void views.names.refresh().catch(() => undefined)}
/>

<style>
  .menus {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-2);
  }
  /* The flag is a suffix after the sentence, on a line of its own, and it never breaks at its dashes. */
  .stack {
    display: grid;
    gap: var(--cinder-space-1);
    white-space: normal;
  }
  .reason {
    font-size: var(--cinder-text-sm);
  }
  .suffix {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-xs, 0.75rem);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .suffix code {
    white-space: nowrap;
  }
</style>

<script lang="ts" module>
  // How one row of a view run shows its exact-Run details. A row can have details, can have been
  // refused or missing, or can fall beyond the 20 rows each page enriches. They look different on purpose.
  import { Badge } from '@lostgradient/cinder';
  import type { Enriched } from '../sample-operator';
  import { enrichmentCodeLabel } from '../sample-operator';
  export { enrichmentCell };
</script>

{#snippet enrichmentCell(detail: Enriched)}
  {#if detail.state === 'observed'}
    <span class="enriched">{detail.detail}</span>
  {:else if detail.state === 'unavailable'}
    <span class="enriched"><Badge size="sm" variant={detail.code === 'FORBIDDEN' ? 'warning' : 'neutral'}>{enrichmentCodeLabel[detail.code] ?? detail.code}</Badge></span>
  {:else}
    <span class="enriched muted">Not requested</span>
  {/if}
{/snippet}

<script lang="ts">
  // Saved views: named, portable Visibility queries kept in the host's views directory. Choosing one
  // runs it. Two built-in views are read-only; any other can be saved over or deleted. Without a
  // views directory none of this exists, and the page says what enables it.
  import { Button, Callout, Checkbox, CheckboxGroup, CodeBlock, DescriptionList, FormField, InlineConfirm, Input, Modal, Select, Text, Textarea, Toggle } from '@lostgradient/cinder';
  import { deepLink } from '../state.svelte';
  import { bundleBytes, bundleText, destinationViews, enrichmentMaximum, importBundle, invalidBundleMessage, maximumBundleBytes, maximumPortableViews, sealBundle, verifyBundleText, type ViewBundle } from '../sample-operator';
  import { builtInViews, effectiveQuery, hostViews, savedViews, viewAsOf, viewNamePattern, windowChoices, windowText, type ViewSample } from '../sample-observations';

  let {
    query,
    active = $bindable(''),
    onrun,
    enrich = $bindable(false),
  }: {
    query: string;
    active: string;
    onrun: (view: ViewSample | null) => void;
    /** Ask the view run to add exact-Run details to the rows of each page. Only a saved view can. */
    enrich?: boolean;
  } = $props();

  // A link can open the page with two saved views already there, so the bundle states can be reached.
  if (deepLink.parameters.views === 'seeded' && savedViews.length === 0) {
    savedViews.push({ name: 'failed-orders', query: "WorkflowType = 'order' AND ExecutionStatus = 'Failed'", builtIn: false, sinceSeconds: 604_800 }, { name: 'slow-approvals', query: "WorkflowType = 'approval' AND ExecutionStatus = 'Running'", builtIn: false });
  }

  let configured = $state(hostViews.configured);
  $effect(() => {
    hostViews.configured = configured;
  });
  // The saved list is shared with the Attention page, so it lives outside this component.
  let saved = $state<ViewSample[]>([...savedViews]);
  let saving = $state(false);
  let name = $state('');
  let windowSeconds = $state('');
  let nameError = $state<string | undefined>(undefined);
  let confirmDelete = $state(false);
  let notice = $state('');

  // Moving views between projects: `view.export` seals a bundle and `view.import` copies it in.
  let exporting = $state(deepLink.parameters.bundle === 'export');
  let project = $state('orders-views');
  let projectError = $state<string | undefined>(undefined);
  let picked = $state<Record<string, boolean>>({});
  let sealed = $state<ViewBundle | null>(null);
  let exportError = $state<{ code: string; message: string } | null>(null);
  let exportOutcome = $state('sealed');
  let importing = $state(deepLink.parameters.bundle === 'import');
  let bundleInput = $state('');
  let destination = $state('orders');
  let importError = $state(false);
  let imported = $state<{ imported: string[]; skipped: string[]; source: string; destination: string } | null>(null);
  const toKiB = (bytes: number) => (bytes / 1024).toFixed(1);
  function seal() {
    exportError = null;
    sealed = null;
    if (!viewNamePattern.test(project)) {
      projectError = 'Use lowercase letters, digits and dashes, starting with a letter or digit, up to 64 long';
      return;
    }
    projectError = undefined;
    const chosen = saved.filter((item) => picked[item.name]);
    const views = (chosen.length ? chosen : saved).slice(0, maximumPortableViews);
    if (!views.length) {
      exportError = { code: 'NOT_FOUND', message: 'No saved views were found to export.' };
      return;
    }
    if (exportOutcome === 'large') {
      exportError = { code: 'CONFLICT', message: 'Select a smaller group of views for this export.' };
      return;
    }
    sealed = sealBundle(project, 'default', views.map(({ name, query: text, sinceSeconds }) => ({ name, query: text, ...(sinceSeconds && { sinceSeconds }) })));
  }
  $effect(() => {
    void bundleInput;
    importError = false;
    imported = null;
  });
  function useExported() {
    if (sealed) bundleInput = bundleText(sealed);
    imported = null;
    importError = false;
  }
  /** Changes one character inside a view's query, which the bundle's checksum no longer matches. */
  function tamper() {
    bundleInput = bundleInput.replace(/(ExecutionStatus = ')(\w)/, (_, head: string, letter: string) => `${head}${letter === 'X' ? 'Y' : 'X'}`);
    imported = null;
    importError = false;
  }
  function runImport() {
    imported = null;
    const result = verifyBundleText(bundleInput);
    importError = !result.ok;
    if (!result.ok) return;
    const existing = destination === 'default' ? saved.map((item) => item.name) : (destinationViews[destination] ?? []);
    const outcome = importBundle(result.bundle, existing);
    if (destination === 'default') {
      for (const view of result.bundle.views.filter((item) => outcome.imported.includes(item.name))) savedViews.push({ name: view.name, query: view.query, builtIn: false, ...(view.sinceSeconds && { sinceSeconds: view.sinceSeconds }) });
      saved = [...savedViews];
    }
    imported = { ...outcome, source: result.bundle.sourceNamespace, destination };
  }

  const all = $derived([...builtInViews, ...saved]);
  const view = $derived(all.find((item) => item.name === active));
  const asOfText = new Date(viewAsOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });

  function choose(next: string) {
    active = next;
    confirmDelete = false;
    notice = '';
    onrun(all.find((item) => item.name === next) ?? null);
  }
  function openSave() {
    name = '';
    nameError = undefined;
    windowSeconds = '';
    saving = true;
  }
  function save() {
    if (!viewNamePattern.test(name)) {
      nameError = 'Use lowercase letters, digits and dashes, starting with a letter or digit, up to 64 long';
      return;
    }
    if (builtInViews.some((item) => item.name === name)) {
      nameError = `${name} is a built-in view and is read-only`;
      return;
    }
    const next: ViewSample = { name, query: query.trim(), builtIn: false, ...(windowSeconds && { sinceSeconds: Number(windowSeconds) }) };
    const at = savedViews.findIndex((item) => item.name === name);
    if (at >= 0) savedViews[at] = next;
    else savedViews.push(next);
    saved = [...savedViews];
    saving = false;
    active = name;
    notice = `Saved view ${name}. Anyone using the same views directory can run it.`;
  }
  function remove() {
    const at = savedViews.findIndex((item) => item.name === active);
    if (at >= 0) savedViews.splice(at, 1);
    saved = [...savedViews];
    notice = `Deleted view ${active}.`;
    active = '';
    confirmDelete = false;
  }
</script>

<section class="views" aria-label="Saved views">
  {#if !configured}
    <Callout variant="neutral" title="Saved views are not configured here">
      Views live in a directory the host shares between the CLI and MCP. Start both with <code>--views-directory PATH</code> to list, save, run, delete, export and import them. Until then, the filter below works as usual.
    </Callout>
  {:else}
    <div class="row">
      <Select
        id="view-select"
        label="View"
        size="sm"
        value={active}
        onValueChange={choose}
        options={[{ value: '', label: 'No view, my own query' }, ...all.map((item) => ({ value: item.name, label: `${item.name}${item.builtIn ? ', built in' : ''}` }))]}
      />
      <Button variant="secondary" size="sm" label="Save as view" disabled={!query.trim()} onclick={openSave} />
      <Button variant="ghost" size="sm" label="Export views" onclick={() => (exporting = true)} />
      <Button variant="ghost" size="sm" label="Import views" onclick={() => (importing = true)} />
      {#if view && !view.builtIn}
        <Button variant="ghost" size="sm" label="Delete view" onclick={() => (confirmDelete = true)} />
      {/if}
    </div>
    <InlineConfirm prompt={`Delete the view ${active}? Its query is not deleted.`} confirmLabel="Delete view" bind:open={confirmDelete} destructive onConfirm={remove} />
    {#if view}
      <div class="detail">
        <div class="badges">
          <Badge size="sm" monospace>{view.name}</Badge>
          {#if view.builtIn}<Badge size="sm">Built in, read-only</Badge>{/if}
          <Badge size="sm">{windowText(view.sinceSeconds)}</Badge>
        </div>
        <Text variant="caption">
          View {view.name} runs <code>{effectiveQuery(view)}</code>, as of {asOfText}. A next page must send the same as-of time, so a view that moves with the clock does not shift under a continuation.
        </Text>
      </div>
    {/if}
    <div class="enrich">
      <Toggle id="view-enrichment" label="Add exact-Run details to each page of rows" bind:checked={enrich} disabled={!view} />
      <Text variant="caption" as="p">
        {#if !view}Details come from running a saved view, so choose one first. A query you type yourself has no enrichment.{:else}
          The view run also describes the first {enrichmentMaximum} rows of each page, one exact Run at a time, so a row can be unavailable or not authorized on its own. The page of rows and its continuation are the same with or without it.{/if}
      </Text>
    </div>
    {#if !view && notice}
      <Text variant="caption" as="span">{notice}</Text>
    {:else if !view}
      <Text variant="caption">Choose a view to run its query here, or save the query below under a name.</Text>
    {/if}
  {/if}
  <Toggle id="views-configured" label="Example: the host has a views directory" bind:checked={configured} />
</section>

<Modal bind:open={saving} title="Save this query as a view" description="A view is a name, a query and an optional window on Start Time. It is portable: use Export views to seal it into a bundle, and Import views to copy it into another namespace.">
  <div class="form">
    <Text variant="caption">Saves <code>{query.trim()}</code></Text>
    <FormField id="view-name" label="Name" error={nameError} description="Saving a name that exists replaces that view">
      <Input id="view-name" bind:value={name} placeholder="failed-orders" oninput={() => (nameError = undefined)} />
    </FormField>
    <Select id="view-window" label="Window" description="A relative window narrows the query to runs that started within it" bind:value={windowSeconds} options={windowChoices} />
  </div>
  {#snippet footer()}
    <Button variant="ghost" label="Cancel" onclick={() => (saving = false)} />
    <Button variant="primary" label="Save view" onclick={save} />
  {/snippet}
</Modal>

<Modal bind:open={exporting} title="Export views" description={`Seals up to ${maximumPortableViews} custom views into one versioned bundle of at most ${maximumBundleBytes / 1024} KiB. Built-in views are not exported.`}>
  <div class="form">
    <FormField id="export-project" label="Project name" error={projectError} description="Names the bundle, not the views">
      <Input id="export-project" bind:value={project} oninput={() => (projectError = undefined)} />
    </FormField>
    {#if saved.length}
      <CheckboxGroup label="Views to include" description={`Leave every box clear to export all ${saved.length} custom ${saved.length === 1 ? 'view' : 'views'}. Each name goes in at most once.`}>
        {#each saved as item (item.name)}
          <Checkbox id={`export-${item.name}`} label={item.name} bind:checked={() => !!picked[item.name], (value) => (picked[item.name] = value)} />
        {/each}
      </CheckboxGroup>
    {:else}
      <Text variant="caption" as="p">There are no custom views in this namespace yet, and built-in views are not exported. Pressing Seal bundle shows what the host answers.</Text>
    {/if}
    <Select id="export-outcome" size="sm" label="Example: how the host answers" bind:value={exportOutcome} options={[{ value: 'sealed', label: 'It seals the bundle' }, { value: 'large', label: 'The bundle would be over 512 KiB' }]} />
    {#if exportError}
      <Callout variant="warning" title={exportError.message}>Nothing was exported. <code class="error-code">{exportError.code}</code></Callout>
    {/if}
    {#if sealed}
      <DescriptionList
        stack
        items={[
          { term: 'Bundle', definition: `Version ${sealed.version}, ${sealed.mode}` },
          { term: 'Project', definition: { type: 'code', value: sealed.project } },
          { term: 'Source namespace', definition: { type: 'code', value: sealed.sourceNamespace } },
          { term: 'Views', definition: `${sealed.views.length} of at most ${maximumPortableViews}` },
          { term: 'Size', definition: `${toKiB(bundleBytes(sealed))} KiB of ${maximumBundleBytes / 1024} KiB` },
          { term: 'Checksum', definition: { type: 'code', value: sealed.sha256 } },
        ]}
      />
      <CodeBlock code={bundleText(sealed)} language="json" />
      <Text variant="caption" as="p">Example. The sample checksum is a stand-in for the SHA-256 a real bundle carries. Any change to the contents makes import refuse it.</Text>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" label="Close" onclick={() => (exporting = false)} />
    <Button variant="primary" label="Seal bundle" onclick={seal} />
  {/snippet}
</Modal>

<Modal bind:open={importing} title="Import views" description="Copies the views a bundle holds into a namespace. A view the namespace already has is skipped, never replaced.">
  <div class="form">
    <Textarea id="import-bundle" label="Bundle" variant="code" rows={8} bind:value={bundleInput} />
    <div class="row">
      <Button variant="secondary" size="sm" label="Use the bundle I just exported" disabled={!sealed} onclick={useExported} />
      <Button variant="ghost" size="sm" label="Change one character" disabled={!bundleInput} onclick={tamper} />
    </div>
    <Select id="import-destination" label="Import into namespace" bind:value={destination} options={Object.keys(destinationViews).map((name) => ({ value: name, label: name }))} />
    {#if importError}
      <Callout variant="warning" title={invalidBundleMessage}>INVALID_INPUT. The bundle may be malformed, edited, or too large; the host does not say which. Nothing was imported.</Callout>
    {/if}
    {#if imported}
      <Callout variant="neutral" title={`${imported.imported.length} copied, ${imported.skipped.length} skipped`}>
        Copied views now run against <code>{imported.destination}</code>: each one's namespace was rewritten from <code>{imported.source}</code>.
      </Callout>
      <DescriptionList
        stack
        items={[
          { term: 'Copied', definition: imported.imported.length ? imported.imported.join(', ') : 'None' },
          { term: 'Skipped', definition: imported.skipped.length ? `${imported.skipped.join(', ')}. The namespace already has a view by that name, or it is a built-in view` : 'None' },
        ]}
      />
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" label="Close" onclick={() => (importing = false)} />
    <Button variant="primary" label="Import bundle" disabled={!bundleInput.trim()} onclick={runImport} />
  {/snippet}
</Modal>

<style>
  .enrich { display: grid; gap: var(--cinder-space-1); }
  .row { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  :global(.enriched) { font-size: var(--cinder-text-sm); overflow-wrap: anywhere; }
  :global(.enriched.muted) { color: var(--cinder-text-muted); }
  .views { display: grid; gap: var(--cinder-space-3); }
  .row { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: end; }
  .detail { display: grid; gap: var(--cinder-space-2); }
  .badges { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  .form { display: grid; gap: var(--cinder-space-4); }
  code { font-family: var(--cinder-font-mono); overflow-wrap: anywhere; }
</style>

<script lang="ts">
  // The frame every run page shares. It is the page's grid: the header, the tabs and the loading
  // placeholder span the full width, and the page's content and its optional rail start together on
  // the first row under the tabs. The header's status is the one status of the run and follows what
  // the page shows: whether the run is open or closed is one fact (the scenario), so Now, History and
  // the other tabs always agree, and a paused run says so on every tab.
  import type { Snippet } from 'svelte';
  import { Select } from '@lostgradient/cinder';
  import ExampleControls from './example-controls.svelte';
  import RunHeader from './run-header.svelte';
  import RunLoading from './run-loading.svelte';
  import ScenarioControl from './scenario-control.svelte';
  import { runChoices, runs, shortRun, workflowTypeOf } from '../sample';
  import { href, workflowHref } from '../links';
  import { failureOf } from '../run-analysis';
  import { deepLink, prototype } from '../state.svelte';

  let { tab, children, rail }: { tab: string; children: Snippet; /** Facts that sit beside the content from 1100px up. */ rail?: Snippet } = $props();

  const sample = $derived(runs[prototype.runId]);
  const closed = $derived(prototype.scenario === 'closed');
  // One word, from one place, so the header can never disagree with the page under it or with another tab.
  const shownStatus = $derived(closed ? sample.status : prototype.paused ? 'Paused' : 'Running');
  const failed = $derived(failureOf(sample) !== null);
  // A run that has not failed, or has not closed yet, has nothing to show on the Failure tab, so the strip offers it only to a run that closed with a failure,
  // and it is the same strip on every tab of that run: the tab does not appear because you are standing on it.
  const failureOffered = $derived(failed && closed);
  const tabs = $derived(
    [
      { id: 'run-now', label: 'Now' },
      { id: 'run-history', label: 'History' },
      { id: 'run-failure', label: 'Failure' },
      { id: 'run-messages', label: 'Messages' },
      { id: 'run-payloads', label: 'Payloads' },
      { id: 'run-actions', label: 'Actions' },
    ].filter((item) => item.id !== 'run-failure' || failureOffered),
  );
  // The address names the run shown, so copying it opens this run on this tab. Choosing another
  // run drops parameters that belonged to the last one, such as an open event.
  const stateParameter = $derived(prototype.scenario === 'open-polling' ? '' : prototype.scenario);
  $effect(() => {
    // An address that names the Failure tab of a run that has no failure to show opens the run's Now tab instead.
    if (tab === 'run-failure' && !failureOffered) {
      location.replace(href('run-now', { run: prototype.runId, scenario: stateParameter }));
      return;
    }
    const runId = prototype.runId;
    const kept = deepLink.parameters.run === runId ? deepLink.parameters : { run: runId };
    // The address also names how the run is, so a copied link opens the same run in the same state.
    const next = href(tab, { ...kept, run: runId, scenario: stateParameter, moment: '' });
    if (location.hash !== next) {
      history.replaceState(null, '', next);
      deepLink.parameters = { ...kept, run: runId };
    }
  });
</script>

<div class="frame">
  <RunHeader
    title={workflowTypeOf(prototype.runId) ?? sample.workflowId}
    crumbs={[
      { label: 'default', href: '#attention' },
      { label: 'Executions', href: '#executions' },
      { label: sample.workflowId, href: workflowHref(sample.workflowId) },
      { label: `Run ${shortRun(sample.runId)}` },
    ]}
    statusWord={shownStatus}
    tabs={tabs.map((item) => ({ ...item, href: href(item.id, { run: prototype.runId, scenario: stateParameter }) }))}
    current={tab}
  />

  <ScenarioControl />
  <ExampleControls>
    <Select id="example-run" label="Example run" size="sm" bind:value={prototype.runId} options={runChoices.map((choice) => ({ value: choice.id, label: choice.label }))} />
  </ExampleControls>

  {#if prototype.example === 'loading'}
    <RunLoading {tab} />
  {:else}
    <div class="body" class:with-rail={rail}>
      <div class="content">{@render children()}</div>
      {#if rail}<aside class="rail" aria-label="Run details">{@render rail()}</aside>{/if}
    </div>
  {/if}
</div>

<style>
  .frame { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .body { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; align-items: start; }
  .body.with-rail { grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); gap: var(--cinder-space-7); }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; align-content: start; }
  .rail { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  /* The grid's gap is the one space between sections. Cinder adds its own top margin to a section that follows
     another, which doubled it (a 56px band under the chart, 80px between rail groups). */
  .content > :global(.cinder-section), .rail > :global(.cinder-section) { margin-block-start: 0; }
  /* A rail group's heading must read as higher than its rows' labels, which are bold too. */
  .rail :global(.cinder-section__title) { font-size: var(--cinder-text-lg); }
  /* Below 1100px the facts move into the content, so the rail does not take a column of its own. */
  @media (max-width: 1100px) {
    .body.with-rail { grid-template-columns: minmax(0, 1fr); }
    .rail { display: none; }
  }
</style>

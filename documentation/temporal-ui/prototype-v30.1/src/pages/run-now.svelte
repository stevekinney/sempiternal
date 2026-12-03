<script lang="ts">
  import StatusBadge from '../components/status-badge.svelte';
  import { Callout, Collapsible, CopyButton, DescriptionList, Link, Section, Segment, SegmentedControl, Select, Spotlight, Text } from '@lostgradient/cinder';
  import ClosedResult from '../components/closed-result.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import ExplanationPanel from '../components/explanation-panel.svelte';
  import Frontier from '../components/frontier.svelte';
  import RunFrame from '../components/run-frame.svelte';
  import StackTrace from '../components/stack-trace.svelte';
  import { explainOpenRun, explainVariants, errorCodeText, partialReasonText, type ExplainVariant } from '../sample-observations';
  import { openAtMs, runs, seconds, shortRun } from '../sample';
  import { buildHref, href, taskQueueHref, taskQueueOf, workflowHref } from '../links';
  import { deepLink, prototype } from '../state.svelte';

  const sample = $derived(runs[prototype.runId]);
  const queue = $derived(taskQueueOf(prototype.runId) ?? 'orders');
  const linkedVariant = deepLink.parameters.explain;
  // A run that was paused stays paused on every tab, so the choice is read from the shared fact and written back to it.
  let variant = $state<ExplainVariant>(explainVariants.some((item) => item.value === linkedVariant) ? (linkedVariant as ExplainVariant) : prototype.paused ? 'paused' : 'pending');
  $effect(() => {
    prototype.paused = variant === 'paused';
  });
  const closed = $derived(prototype.scenario === 'closed');
  const t = $derived(closed ? sample.endMs + 1 : openAtMs(sample));
  const explanation = $derived(explainOpenRun(prototype.runId, t, variant, queue, prototype.scenario !== 'open-no-worker'));
  const blocked = $derived(explanation.blocking);
  const headline = $derived.by(() => {
    if (closed) return '';
    if (variant === 'paused') return 'This run is paused';
    if (blocked.state === 'observed-pending-work') {
      const first = blocked.work[0];
      return first.kind === 'workflow-task' ? 'The worker is deciding what to do next' : `Waiting on ${first.kind.replace('-workflow', '')} ${first.id ?? ''}${blocked.work.length > 1 ? ` and ${blocked.work.length - 1} more` : ''}`.replace(/\s+/g, ' ').trim();
    }
    return 'The observations leave the blocker unknown';
  });
  // The one caveat of the page, said once, and only when the observations are partial or unknown.
  const caveatText = $derived.by(() => {
    const history = explanation.history;
    if (history.state === 'partial') return `${partialReasonText[history.reason]} This may be missing something.`;
    if (history.state === 'unavailable') return `${errorCodeText[history.code] ?? history.code}, so this rests on Describe alone.`;
    if (blocked.state === 'unknown') return 'Nothing pending was reported, so these observations cannot say what the run is waiting for.';
    return '';
  });
  const polling = $derived(prototype.scenario !== 'open-no-worker');
  const queueFacts = $derived.by(() => {
    const observed = explanation.taskQueue;
    if (observed.state !== 'observed') return [{ term: 'Queue', definition: `Unavailable: ${errorCodeText[observed.code] ?? observed.code}` }];
    const stats = observed.statistics;
    return [
      { term: 'Queue', definition: { type: 'code', value: observed.name }, href: taskQueueHref(observed.name) },
      { term: 'Recent pollers', definition: observed.recentPollers.state === 'reported' ? String(observed.recentPollers.count) : 'Unavailable' },
      // A backlog of nothing is no information; it shows only when there is work waiting or the read failed.
      ...(stats.state === 'reported' && stats.backlog !== '0' ? [{ term: 'Backlog', definition: `${stats.backlog} waiting, oldest ${stats.age}` }] : []),
      ...(stats.state === 'unreported' ? [{ term: 'Backlog', definition: 'Not reported by the server' }] : []),
      ...(stats.state === 'unavailable' ? [{ term: 'Backlog', definition: `Unavailable: ${errorCodeText[stats.code] ?? stats.code}` }] : []),
    ];
  });
  const diagnoseHref = $derived(href('task-queue', { queue, taskType: 'workflow', interval: '0', from: 'explain' }));
  const facts = $derived([
    { term: 'Workflow ID', definition: workflowId, wide: true },
    { term: 'Run', definition: runLabel },
    { term: 'Events', definition: String(sample.events.filter((event) => closed || event.timeMs <= t).length) },
  ]);
  const override = $derived(prototype.version.override);
  const by = $derived(prototype.version.overrideBy ? `, set by ${prototype.version.overrideBy}` : '');
  const versioning = $derived([
    { term: 'Deployment', definition: { type: 'code', value: 'orders' }, href: href('deployments') },
    prototype.version.behavior === 'Pinned'
      ? { term: 'Pinned to', definition: { type: 'code', value: prototype.version.buildId }, href: buildHref(prototype.version.buildId) }
      : { term: 'Follows', definition: { type: 'code', value: prototype.version.buildId }, href: buildHref(prototype.version.buildId) },
    // An override is a row only when there is one.
    ...(override.type === 'none'
      ? []
      : [
          {
            term: 'Override',
            definition: override.type === 'auto-upgrade' ? `Upgrade automatically${by}` : override.type === 'pinned' ? `Pinned to ${override.buildId}${by}` : `Move once to ${override.buildId}${by}`,
          },
        ]),
  ]);
  const eventHref = (id: number) => href('run-history', { run: prototype.runId, event: String(id) });
</script>

{#snippet workflowId()}
  <span class="identifier"><code>{sample.workflowId}</code><CopyButton value={sample.workflowId} label="Copy the workflow ID" copiedLabel="Workflow ID copied" /></span>
{/snippet}
{#snippet runLabel()}
  <span class="identifier"><code>{shortRun(sample.runId)}</code><CopyButton value={sample.runId} label="Copy the run ID" copiedLabel="Run ID copied" /></span>
{/snippet}

{#snippet runDetails()}
  <Section title="Run" level={3}>
    <div class="rail-group"><DescriptionList items={facts} stack /></div>
  </Section>
  {#if !closed}
    <Section title="Task queue" level={3}>
      <div class="rail-group">
        <DescriptionList items={queueFacts} stack />
        <Link href={diagnoseHref}>Diagnose this queue</Link>
      </div>
    </Section>
  {/if}
  <Section title="Versioning" level={3}>
    <div class="rail-group">
      <DescriptionList items={versioning} stack />
      <Link href={href('run-actions', { run: prototype.runId, action: 'version' })}>Change the version</Link>
    </div>
  </Section>
{/snippet}

{#snippet chart()}
  <Section title="Over time" level={2}>
    <Frontier {sample} asOfMs={closed ? null : t} colorBy={closed ? 'outcome' : 'kind'} {eventHref} />
  </Section>
{/snippet}

<!-- Where the rail is not, the run's facts follow the story: the answer comes first, and who the run is waits in a disclosure. -->
{#snippet compactDetails(withQueue: boolean)}
  <Collapsible trigger="Run details" class="compact">
    <div class="details">
      <Section title="Run" level={3}>
        <div class="rail-group"><DescriptionList items={facts} stack /></div>
      </Section>
      {#if withQueue}
        <Section title="Task queue" level={3}>
          <div class="rail-group">
            <DescriptionList items={queueFacts} stack />
            <Link href={diagnoseHref}>Diagnose this queue</Link>
          </div>
        </Section>
      {/if}
      <Section title="Versioning" level={3}>
        <div class="rail-group">
          <DescriptionList items={versioning} stack />
          <Link href={href('run-actions', { run: prototype.runId, action: 'version' })}>Change the version</Link>
        </div>
      </Section>
    </div>
  </Collapsible>
{/snippet}

<RunFrame tab="run-now">
  {#snippet rail()}{@render runDetails()}{/snippet}

  <ExampleControls>
    {#if !closed}
      <Select id="explain-example" label="Show the explanation as" size="sm" bind:value={variant} options={explainVariants.map((item) => ({ value: item.value, label: item.label }))} />
    {/if}
  </ExampleControls>

  {#if closed}
    <ClosedResult runId={prototype.runId} />
    {@render chart()}
    {@render compactDetails(false)}
  {:else}
    <div class="focal">
      {#if caveatText}
        <Spotlight value={headline}>
          {#snippet caveat()}{caveatText}{/snippet}
        </Spotlight>
      {:else}
        <Spotlight value={headline} />
      {/if}
      {#if !polling}
        <Callout variant="warning">
          No worker polls <code>{queue}</code>, so nothing here will progress. <Link href={diagnoseHref}>Diagnose the queue</Link>
        </Callout>
      {/if}
    </div>
    <ExplanationPanel {explanation} runId={prototype.runId} {queue} at={t}>
      {#snippet between()}
        {@render chart()}
      {/snippet}
    </ExplanationPanel>
    {@render compactDetails(true)}
    <StackTrace />
  {/if}
</RunFrame>

<style>
  .focal { display: grid; gap: var(--cinder-space-3); }
  .rail-group { display: grid; gap: var(--cinder-space-3); }
  /* A group's rows start where its heading does: the list's own inset is taken off. */
  .rail-group :global(.cinder-description-list__row) { padding-inline: 0; }
  .identifier { display: inline-flex; align-items: baseline; gap: var(--cinder-space-1); min-inline-size: 0; max-inline-size: 100%; }
  .identifier code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-inline-size: 0; }
  .details :global(.cinder-description-list__row) { padding-inline: 0; }
  .details { display: grid; gap: var(--cinder-space-5); }
  /* The same group headings as the rail: higher than the row labels under them, and one gap between groups. */
  .details > :global(.cinder-section) { margin-block-start: 0; }
  .details :global(.cinder-section__title) { font-size: var(--cinder-text-lg); }
  /* The compact forms exist only where the rail does not. */
  .compact, :global(.compact) { display: none; }
  @media (max-width: 1100px) {
    .compact, :global(.compact) { display: block; }
  }
</style>

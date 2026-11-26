<script lang="ts">
  // The facts about one run, in the groups the Now page keeps them in: the run itself, the task
  // queue it is on (open runs only) and the worker versioning it reports. The same groups sit in
  // the rail from 1100px and in one closed disclosure below it, so this draws one list of groups
  // and the page decides where it goes.
  import {
    Collapsible,
    CopyButton,
    DescriptionList,
    Link,
    Section,
  } from '@lostgradient/cinder';
  import { shortRun } from '../../lib/run/identifiers.js';
  import type { RunVersioning } from '../../lib/run/run-versioning.js';

  type Fact = {
    term: string;
    definition: unknown;
    href?: string;
    wide?: boolean;
  };
  let {
    workflowId,
    runId,
    events,
    queue,
    versioning,
    changeVersionHref,
    diagnoseHref,
    deploymentHref,
    placement,
  }: {
    /** `rail` is the column beside the content; `disclosure` is the closed "Run details" under it, for a page too narrow for a rail. */
    placement: 'rail' | 'disclosure';
    workflowId: string;
    runId: string;
    /** How many events the History holds, when the description says. */
    events: number | undefined;
    /** The queue group; left out for a closed run, which has no queue to diagnose. */
    queue: { facts: Fact[] } | undefined;
    versioning: RunVersioning;
    /** Left out for a closed run, whose version cannot change. */
    changeVersionHref: string | undefined;
    diagnoseHref: string | undefined;
    deploymentHref: string | undefined;
  } = $props();

  const overrideText = $derived.by(() => {
    const by =
      versioning.overrideBy === undefined
        ? ''
        : `, set by ${versioning.overrideBy}`;
    switch (versioning.override.type) {
      case 'none':
        return undefined;
      case 'auto-upgrade':
        return `Upgrade automatically${by}`;
      case 'pinned':
        return `Pinned to ${versioning.override.buildId}${by}`;
      case 'one-time':
        return `Move once to ${versioning.override.buildId}${by}`;
      case 'pinned-to-current-build':
        return `Pinned to its current build${by}`;
      default:
        return `Set, in a form this page does not read${by}`;
    }
  });
  const versionFacts = $derived.by((): Fact[] => {
    const facts: Fact[] = [];
    if (versioning.deployment !== undefined)
      facts.push({
        term: 'Deployment',
        definition: { type: 'code', value: versioning.deployment },
        ...(deploymentHref === undefined ? {} : { href: deploymentHref }),
      });
    if (versioning.buildId !== undefined)
      facts.push({
        term:
          versioning.behavior === 'pinned'
            ? 'Pinned to'
            : versioning.behavior === 'auto-upgrade'
              ? 'Follows'
              : 'Build',
        definition: { type: 'code', value: versioning.buildId },
      });
    // An override is a row only when there is one.
    if (overrideText !== undefined)
      facts.push({ term: 'Override', definition: overrideText });
    return facts;
  });
  const runFacts = $derived.by((): Fact[] => [
    { term: 'Workflow ID', definition: workflowIdValue, wide: true },
    { term: 'Run', definition: runValue },
    ...(events === undefined
      ? []
      : [{ term: 'Events', definition: String(events) }]),
  ]);
</script>

{#snippet workflowIdValue()}
  <span class="identifier">
    <code>{workflowId}</code>
    <CopyButton
      value={workflowId}
      label="Copy the workflow ID"
      copiedLabel="Workflow ID copied"
    />
  </span>
{/snippet}
{#snippet runValue()}
  <span class="identifier">
    <code title={runId}>{shortRun(runId)}</code>
    <CopyButton
      value={runId}
      label="Copy the run ID"
      copiedLabel="Run ID copied"
    />
  </span>
{/snippet}

{#snippet groups()}
  <div data-shape-block={`${placement}-run`}>
    <Section title="Run" level={3}>
      <div class="group">
        <DescriptionList items={runFacts as never} stack />
      </div>
    </Section>
  </div>
  {#if queue !== undefined}
    <div data-shape-block={`${placement}-queue`}>
      <Section title="Task queue" level={3}>
        <div class="group">
          <DescriptionList items={queue.facts as never} stack />
          {#if diagnoseHref !== undefined}<Link href={diagnoseHref}>
              Diagnose this queue
            </Link>{/if}
        </div>
      </Section>
    </div>
  {/if}
  <!-- A group with nothing to say is not drawn: a closed run that reports no versioning has no
       facts and no way to change its version, so the heading would head an empty section. -->
  {#if versionFacts.length > 0 || changeVersionHref !== undefined}
    <div data-shape-block={`${placement}-versioning`}>
      <Section title="Versioning" level={3}>
        <div class="group">
          {#if versionFacts.length > 0}
            <DescriptionList items={versionFacts as never} stack />
          {:else}
            <p class="none">This run reports no worker versioning.</p>
          {/if}
          {#if changeVersionHref !== undefined}<Link href={changeVersionHref}>
              Change the version
            </Link>{/if}
        </div>
      </Section>
    </div>
  {/if}
{/snippet}

{#if placement === 'rail'}
  <div class="rail-groups" data-run-details="rail">{@render groups()}</div>
{:else}
  <!-- Where the rail is not, the run's facts follow the story: the answer comes first, and who the run is waits in a disclosure. -->
  <div class="compact" data-run-details="disclosure" data-shape-block="details">
    <Collapsible trigger="Run details">
      <div class="rail-groups stacked">{@render groups()}</div>
    </Collapsible>
  </div>
{/if}

<style>
  .rail-groups {
    display: contents;
  }
  .rail-groups.stacked {
    display: grid;
    gap: var(--cinder-space-5);
  }
  .rail-groups.stacked :global(.cinder-section) {
    margin-block-start: 0;
  }
  .rail-groups.stacked :global(.cinder-section__title) {
    font-size: var(--cinder-text-lg);
  }
  /* The compact form exists only where the rail does not. */
  .compact {
    display: none;
  }
  @media (max-width: 1100px) {
    .compact {
      display: block;
    }
  }
  .group {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .none {
    margin: 0;
    color: var(--cinder-text-muted);
  }
  /* A group's rows start where its heading does: the list's own inset is taken off. */
  .group :global(.cinder-description-list__row) {
    padding-inline: 0;
  }
  .identifier {
    display: inline-flex;
    align-items: baseline;
    gap: var(--cinder-space-1);
    min-inline-size: 0;
    max-inline-size: 100%;
  }
  .identifier code {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-inline-size: 0;
    font-family: var(--cinder-font-mono);
  }
</style>

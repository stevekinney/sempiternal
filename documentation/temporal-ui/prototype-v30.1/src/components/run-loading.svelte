<script lang="ts">
  // The loading state of a run page. The frame above it (breadcrumbs, title, tabs) is real because
  // the route knows it, so this draws only the body, in the shape of the tab that is coming: the
  // same blocks in the same columns, so nothing moves when the data arrives.
  import { Skeleton } from '@lostgradient/cinder';
  import StateGate from './state-gate.svelte';
  import { prototype } from '../state.svelte';
  import { payloadsOf } from '../run-analysis';
  import { openAtMs, runs } from '../sample';
  import { compactBelow, historyColumns } from '../history-columns';

  let { tab }: { tab: string } = $props();
  // The loaded log drops its Kind column on a narrower page; the placeholder does at the same width.
  let compact = $state(false);
  $effect(() => {
    const media = matchMedia(`(max-width: ${compactBelow}px)`);
    const sync = () => (compact = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
  const columns = $derived(historyColumns(compact));
  const closed = $derived(prototype.scenario === 'closed');
  // The loaded Payloads list has the payloads recorded so far: all of them on a closed run, the ones reached by now on an open one. The placeholder holds that many rows.
  const payloadRows = $derived.by(() => {
    const sample = runs[prototype.runId];
    const reached = closed ? null : openAtMs(sample);
    return Math.max(1, payloadsOf(sample).filter((item) => reached === null || (sample.events.find((event) => event.id === item.eventId)?.timeMs ?? 0) <= reached).length);
  });
  // Below 700px the loaded Messages page's worker and source lines wrap onto three lines each.
  let narrow = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 699px)');
    const sync = () => (narrow = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
  let phone = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 639px)');
    const sync = () => (phone = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
  const noun = $derived(({ 'run-now': 'what is open now', 'run-history': 'history', 'run-failure': 'the failure', 'run-messages': 'messages', 'run-payloads': 'payloads', 'run-actions': 'actions' } as Record<string, string>)[tab] ?? 'the run');
</script>

{#snippet facts(count: number)}
  <div class="facts-rows">{#each { length: count } as _, row (row)}<div class="fact"><Skeleton height="0.875rem" width="4.5rem" /><Skeleton height="1rem" width={row % 2 ? '70%' : '90%'} /></div>{/each}</div>
{/snippet}

{#if tab === 'run-history'}
  <!-- The loaded page: a toolbar row, then the log, whose columns are as wide as the loaded log's. -->
  <div class="history">
    <div class="toolbar" aria-hidden="true">
      <span class="item"><Skeleton height="2rem" width="10rem" /></span>
      <span class="item"><Skeleton height="1.5rem" width="9rem" /></span>
      <span class="facts"><Skeleton height="1rem" width="6rem" /><Skeleton height="1rem" width="9rem" /></span>
    </div>
    {#if phone}
      <!-- Below 640px the loaded log is a list of two-line rows with a chevron. -->
      <Skeleton variant="grouped" rows={10} label={`Loading ${noun}`} />
    {:else}
    <StateGate {noun} shape={{ kind: 'table', labels: columns.map((column) => column.label), rows: 12, row: [44, 72], widths: columns.map((column) => column.width), align: columns.map((column) => (column.key === 'time' ? 'end' : 'start')) }} empty={{ title: '', description: '' }}>
      {#snippet children()}{/snippet}
    </StateGate>
    {/if}
  </div>
{:else}
  <div class="shape" data-tab={tab}>
    <Skeleton stillLoadingAfter={10000} stillLoadingLabel={`Still loading ${noun}. This is taking longer than usual.`} onCancel={() => (prototype.example = 'loaded')}>
      {#if tab === 'run-now'}
        <!-- The loaded page, block for block: the headline, what is pending, the chart, the events it cites and the source line, then the stack trace section.
             Each block holds the height the loaded one takes (measured at 390, 768 and 1280), so nothing moves when the data arrives. The run's facts sit in a rail
             from 1100px and in one closed disclosure under the story below it. -->
        <div class="split with-rail">
          <div class="column" data-closed={closed}>
            {#if closed}
              <div class="block result"><Skeleton height="35px" width="min(30rem, 100%)" />{#each { length: 4 } as _, row (row)}<div class="kv"><Skeleton height="1rem" width="7rem" /><Skeleton height="1rem" width={row % 2 ? '16rem' : '11rem'} /></div>{/each}</div>
              <div class="block chart"><Skeleton height="1.5rem" width="8rem" /><Skeleton height="var(--band)" width="100%" /><span class="legend"><Skeleton height="1rem" width="5rem" /><Skeleton height="1rem" width="5rem" /></span></div>
              <div class="below"><Skeleton height="54px" width="100%" /></div>
            {:else}
              <div class="block headline"><Skeleton height="35px" width="min(30rem, 100%)" /></div>
              <div class="block pending"><Skeleton height="1.5rem" width="16rem" /><Skeleton variant="grouped" rows={1} /></div>
              <div class="block chart"><Skeleton height="1.5rem" width="8rem" /><Skeleton height="var(--band)" width="100%" /><span class="legend"><Skeleton height="1rem" width="5rem" /><Skeleton height="1rem" width="5rem" /></span></div>
              <div class="block events"><Skeleton height="1.5rem" width="14rem" /><Skeleton variant="grouped" rows={3} /><Skeleton height="1.25rem" width="9rem" /></div>
              <div class="block source"><Skeleton lines={narrow ? 3 : 2} width="min(44rem, 100%)" /></div>
              <div class="below"><Skeleton height="54px" width="100%" /></div>
              <div class="block stack"><Skeleton height="1.5rem" width="14rem" /><Skeleton height="1rem" width="min(34rem, 100%)" /><Skeleton height="2.25rem" width="min(16rem, 100%)" /></div>
            {/if}
          </div>
          <div class="rail">
            <div class="group run"><Skeleton height="1.75rem" width="6rem" />{@render facts(3)}</div>
            {#if !closed}<div class="group queue"><Skeleton height="1.75rem" width="8rem" />{@render facts(3)}</div>{/if}
            <div class="group versioning"><Skeleton height="1.75rem" width="8rem" />{@render facts(3)}</div>
          </div>
        </div>
      {:else if tab === 'run-failure'}
        <!-- The loaded page: the root cause with the line saying where it was raised, its events and a stack trace to open; then the layers that wrapped it down a rail. -->
        <div class="column">
          <div class="block root">
            <Skeleton height="1rem" width="6rem" />
            <Skeleton height="35px" width="min(34rem, 100%)" />
            <Skeleton lines={narrow ? 3 : 2} width="min(44rem, 100%)" />
            <Skeleton height="1.25rem" width="min(18rem, 70%)" />
            <Skeleton height="1.5rem" width="11rem" />
          </div>
          <div class="block wrapped">
            <Skeleton height="1.5rem" width="10rem" />
            <div class="rail-nodes">
              {#each [0, 1] as node (node)}
                <div class="node"><Skeleton height="1.25rem" width="9rem" /><Skeleton height="1rem" width="min(24rem, 90%)" /><Skeleton height="1rem" width="min(16rem, 70%)" /></div>
              {/each}
            </div>
          </div>
        </div>
      {:else if tab === 'run-messages'}
        <!-- The loaded page: the worker line and the source line, then "Send to this run" with its control, three handlers and the form. -->
        <div class="column">
          <div class="intro"><Skeleton lines={narrow ? 3 : 1} width="min(34rem, 100%)" /><Skeleton lines={narrow ? 3 : 1} width="min(30rem, 100%)" /></div>
          <div class="send">
            <Skeleton height="1.125rem" width="9rem" />
            <div class="composer">
              <span class="segments"><Skeleton height="2rem" width="5rem" /><Skeleton height="2rem" width="5rem" /><Skeleton height="2rem" width="5rem" /></span>
              <Skeleton variant="grouped" rows={2} />
              <Skeleton height="1.75rem" width="9rem" />
              <Skeleton height="1rem" width="7rem" />
              <Skeleton height="3.5rem" width="100%" />
              <Skeleton height="2.5rem" width="7rem" />
            </div>
          </div>
        </div>
      {:else if tab === 'run-actions'}
        <!-- The loaded page: the actions beside the panel from 700px, a select above it below. Neither the list nor the panel is a card. -->
        <div class="column">
          <div class="actions">
            <div class="list">{#each { length: 7 } as _, row (row)}<div class="item"><Skeleton height="1.125rem" width={row % 2 ? '70%' : '55%'} /><Skeleton height="0.875rem" width="90%" /></div>{/each}</div>
            <div class="select"><Skeleton height="2.75rem" width="100%" /></div>
            <div class="panel">
              <div class="panel-head"><Skeleton height="1.5rem" width="14rem" /><Skeleton height="1rem" width="min(24rem, 90%)" /></div>
              <Skeleton height="1.25rem" width="min(30rem, 100%)" />
              <div class="step"><Skeleton height="1.125rem" width="9rem" /><Skeleton height="4.5rem" width="100%" /></div>
              <div class="step"><Skeleton height="1.125rem" width="9rem" /><Skeleton height="3rem" width="100%" /></div>
              <Skeleton height="2.5rem" width="9rem" />
            </div>
          </div>
        </div>
      {:else}
        <!-- Payloads: the list beside the detail from 900px, the list alone below it (the detail opens in a sheet). -->
        <div class="payloads">
          <Skeleton height="1.5rem" width="12rem" />
          <div class="split">
            <Skeleton variant="grouped" rows={payloadRows} />
            <div class="detail"><Skeleton variant="card" lines={5} /></div>
          </div>
        </div>
      {/if}
    </Skeleton>
  </div>
{/if}

<style>
  .shape :global(.cinder-skeleton-group) { display: grid; gap: var(--cinder-space-6); }
  .split { display: grid; grid-template-columns: minmax(0, 17rem) minmax(0, 1fr); gap: var(--cinder-space-7); align-items: start; }
  .split.with-rail { grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); }
  .column { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .intro, .composer { display: grid; gap: var(--cinder-space-3); align-content: start; }
  .send { display: grid; gap: var(--cinder-space-3); align-content: start; }
  .composer { gap: var(--cinder-space-4); max-inline-size: 36rem; justify-items: start; }
  .composer > :global(*) { max-inline-size: 100%; }
  .history { display: grid; gap: var(--cinder-space-4); }
  /* The loaded toolbar: the lens, the toggle, then the count and connection at the end, with the same row heights (a touch target is 44px). */
  .toolbar { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3) var(--cinder-space-5); align-items: center; }
  .item { display: flex; align-items: center; min-block-size: 41px; }
  .facts { display: flex; flex: 1 1 14rem; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--cinder-space-2) var(--cinder-space-5); min-block-size: 26px; }
  @media (pointer: coarse) { .item { min-block-size: 44px; } }
  .payloads { display: grid; gap: var(--cinder-space-5); min-inline-size: 0; }
  .actions { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: var(--cinder-space-7); align-items: start; }
  .legend { display: flex; gap: var(--cinder-space-4); }
  /* Each block holds the height the loaded one takes. The first number is the wide page, then 1100px and under, then a phone. */
  .block { display: grid; gap: var(--cinder-space-3); align-content: start; justify-items: start; min-inline-size: 0; }
  .block > :global(*) { max-inline-size: 100%; }
  .headline { min-block-size: 35px; }
  .pending { min-block-size: 93px; }
  .chart { --band: 86px; min-block-size: 150px; }
  .events { min-block-size: 233px; }
  .source { min-block-size: 36px; }
  .stack { min-block-size: 161px; }
  .result { gap: var(--cinder-space-4); min-block-size: 246px; }
  .kv { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-6); align-items: center; min-block-size: 2.25rem; }
  .root { min-block-size: 183px; }
  .wrapped { min-block-size: 296px; }
  .column[data-closed='true'] .chart { min-block-size: 138px; }
  @media (max-width: 1100px) {
    .chart { --band: 106px; min-block-size: 170px; }
    .column[data-closed='true'] .chart { min-block-size: 189px; --band: 125px; }
    .stack { min-block-size: 175px; }
  }
  @media (max-width: 699px) {
    .chart { --band: 137px; min-block-size: 201px; }
    .source { min-block-size: 54px; }
    .stack { min-block-size: 195px; }
    .root { min-block-size: 233px; }
  }
  .rail { display: grid; gap: var(--cinder-space-6); align-content: start; min-inline-size: 0; }
  .group { display: grid; gap: var(--cinder-space-3); align-content: start; }
  .group.run { min-block-size: 206px; }
  .group.queue, .group.versioning { min-block-size: 180px; }
  .facts-rows { display: grid; gap: var(--cinder-space-3); }
  .fact { display: grid; gap: var(--cinder-space-1); }
  /* The facts live in the disclosure below 1100px, which is one closed bar. */
  .below { display: none; }
  @media (max-width: 1100px) { .below { display: block; } }
  .rail-nodes { display: grid; gap: var(--cinder-space-5); padding-inline-start: var(--cinder-space-6); }
  .node { display: grid; gap: var(--cinder-space-2); justify-items: start; }
  .node > :global(*) { max-inline-size: 100%; }
  .segments { display: flex; gap: var(--cinder-space-2); }
  .panel, .panel-head, .step { display: grid; gap: var(--cinder-space-3); justify-items: start; min-inline-size: 0; }
  .panel { gap: var(--cinder-space-5); min-block-size: 495px; align-content: start; }
  .send { min-block-size: 403px; }
  /* On a touch screen the loaded page's rows are 44px tall, so its blocks are too: the composer, and the failure's events. */
  @media (pointer: coarse) { .send { min-block-size: 447px; } .wrapped { min-block-size: 408px; } }
  @media (pointer: coarse) and (min-width: 700px) { .root { min-block-size: 211px; } }
  @media (max-width: 1100px) { .panel { min-block-size: 700px; } }
  @media (max-width: 699px) { .panel { min-block-size: 785px; } .intro { min-block-size: 151px; } }
  .panel-head { gap: var(--cinder-space-1); }
  .panel > :global(*), .panel-head > :global(*), .step > :global(*) { max-inline-size: 100%; }
  .actions .list { display: grid; gap: var(--cinder-space-3); align-content: start; }
  .item { display: grid; gap: var(--cinder-space-1); padding-block: var(--cinder-space-2); }
  .actions .select { display: none; }
  @media (max-width: 699px) { .actions { grid-template-columns: minmax(0, 1fr); gap: var(--cinder-space-5); } .actions .list { display: none; } .actions .select { display: block; } }
  @media (max-width: 1100px) { .split.with-rail { grid-template-columns: minmax(0, 1fr); } .rail { display: none; } }
  @media (max-width: 899px) { .split { grid-template-columns: minmax(0, 1fr); gap: var(--cinder-space-5); } .split .detail { display: none; } }
</style>

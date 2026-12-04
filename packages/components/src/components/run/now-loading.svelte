<script lang="ts">
  // The loading state of the Now page. The frame above it (breadcrumbs, title, tabs) is real, so
  // this draws only the body, block for block in the shape of what is coming: the same blocks in
  // the same columns, each holding the height the loaded block takes, so nothing moves when the
  // data arrives. `shape` is the run's state as the frame knows it. While the frame has not heard
  // what the run is, the open shape stands in.
  import { Skeleton } from '@lostgradient/cinder';

  let { shape }: { shape: 'open' | 'closed' | 'closed-failed' } = $props();
  const closed = $derived(shape !== 'open');
</script>

{#snippet facts(count: number)}
  <div class="facts-rows">
    {#each { length: count } as _, row (row)}
      <div class="fact">
        <Skeleton height="0.875rem" width="4.5rem" />
        <Skeleton height="1rem" width={row % 2 ? '70%' : '90%'} />
      </div>
    {/each}
  </div>
{/snippet}

<div class="shape" data-now-loading={shape}>
  <Skeleton
    stillLoadingAfter={10000}
    stillLoadingLabel="Still loading what is open now. This is taking longer than usual."
  >
    <div class="split">
      <div class="column">
        {#if closed}
          <div
            class="block result"
            data-shape-block="result"
            data-failed={shape === 'closed-failed'}
          >
            <Skeleton height="35px" width="min(30rem, 100%)" />
            {#each { length: shape === 'closed-failed' ? 6 : 4 } as _, row (row)}
              <div class="kv">
                <Skeleton height="1rem" width="7rem" />
                <Skeleton height="1rem" width={row % 2 ? '16rem' : '11rem'} />
              </div>
            {/each}
          </div>
          <div class="block chart" data-shape-block="chart">
            <Skeleton height="1.125rem" width="8rem" />
            <Skeleton height="var(--band)" width="100%" />
            <span class="legend">
              <Skeleton height="1rem" width="5rem" /><Skeleton
                height="1rem"
                width="5rem"
              />
            </span>
          </div>
          <div class="below" data-shape-block="details">
            <Skeleton height="54px" width="100%" />
          </div>
        {:else}
          <div class="block headline" data-shape-block="headline">
            <!-- The phone's second line and the single wide line are both in the page; the width
                 decides which one shows, so the server's first paint is already right. -->
            <div class="headline-line">
              <Skeleton height="35px" width="100%" />
            </div>
            <div class="headline-second">
              <Skeleton height="35px" width="62%" />
            </div>
          </div>
          <div class="block pending" data-shape-block="pending">
            <Skeleton height="1.125rem" width="16rem" />
            <Skeleton variant="grouped" rows={1} />
          </div>
          <div class="block chart" data-shape-block="chart">
            <Skeleton height="1.5rem" width="8rem" />
            <Skeleton height="var(--band)" width="100%" />
            <span class="legend">
              <Skeleton height="1rem" width="5rem" /><Skeleton
                height="1rem"
                width="5rem"
              />
            </span>
          </div>
          <div class="block events" data-shape-block="events">
            <Skeleton height="1.125rem" width="14rem" />
            <Skeleton variant="grouped" rows={3} />
            <Skeleton height="1rem" width="9rem" />
          </div>
          <div class="block source" data-shape-block="source">
            <div class="source-wide"><Skeleton lines={1} width="100%" /></div>
            <div class="source-narrow"><Skeleton lines={2} width="100%" /></div>
          </div>
          <div class="below" data-shape-block="details">
            <Skeleton height="54px" width="100%" />
          </div>
          <div class="block stack" data-shape-block="stack">
            <Skeleton height="1.25rem" width="14rem" />
            <Skeleton height="1rem" width="min(34rem, 100%)" />
            <Skeleton height="2.25rem" width="min(16rem, 100%)" />
          </div>
        {/if}
      </div>
      <div class="rail">
        <div class="group run" data-shape-block="rail-run">
          <Skeleton height="1.75rem" width="6rem" />{@render facts(1)}
        </div>
        {#if !closed}<div class="group queue" data-shape-block="rail-queue">
            <Skeleton height="1.75rem" width="8rem" />{@render facts(3)}
          </div>{/if}
        <div class="group versioning" data-shape-block="rail-versioning">
          <Skeleton height="1.75rem" width="8rem" />{@render facts(
            closed ? 2 : 3,
          )}
        </div>
      </div>
    </div>
  </Skeleton>
</div>

<style>
  .shape :global(.cinder-skeleton-group) {
    display: grid;
    gap: var(--cinder-space-6);
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 15rem);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  /* The loaded column's rhythm (the kit's `page-layout` rule): a block step between blocks, a
     section step before each block that is a section, and the source line a small step under what
     it cites. */
  .column {
    display: grid;
    min-inline-size: 0;
  }
  .column > * + * {
    margin-block-start: var(--cinder-space-6);
  }
  .column > :is(.pending, .chart, .events, .stack) {
    margin-block-start: var(--cinder-space-8);
  }
  .column > .source {
    margin-block-start: var(--cinder-space-2);
  }
  .block {
    overflow: hidden;
    display: grid;
    gap: var(--cinder-space-3);
    align-content: start;
    justify-items: start;
    min-inline-size: 0;
  }
  .block > :global(*) {
    max-inline-size: 100%;
  }
  .legend {
    display: flex;
    gap: var(--cinder-space-4);
  }
  /* Each block holds the height the loaded one takes, measured on the loaded page at 390, 768 and
     1280 (a spec measures them again): a run waiting on one thing, with a worker versioning report.
     The first number is a laptop with a mouse. A phone's headline wraps onto two lines, a touch
     screen draws its chart bars and its rows 44px tall, and the legend of a failed run wraps. */
  .headline {
    block-size: 35.7px;
  }
  .headline-line {
    inline-size: min(30rem, 100%);
  }
  .headline-second,
  .source-narrow {
    display: none;
  }
  .source-wide,
  .source-narrow {
    inline-size: min(44rem, 100%);
  }
  .pending {
    block-size: 91.3px;
  }
  .chart {
    --band: 132px;
    block-size: 212.9px;
  }
  [data-now-loading='closed'] .chart,
  [data-now-loading='closed-failed'] .chart {
    --band: 92px;
    block-size: 167.9px;
  }
  .events {
    gap: var(--cinder-space-2);
    /* The list and its `more` link: Cinder's link has the touch reach built in, so the block is the
       same height with a mouse and under a touch. */
    block-size: 237.3px;
  }
  .source {
    block-size: 36.2px;
  }
  .stack {
    block-size: 161.4px;
  }
  .result {
    gap: var(--cinder-space-4);
    block-size: 218.2px;
  }
  [data-now-loading='closed-failed'] .result {
    block-size: 377.2px;
  }
  .kv {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-6);
    align-items: center;
    min-block-size: 2.25rem;
  }
  @media (pointer: coarse) {
    .chart {
      --band: 160px;
      block-size: 252.9px;
    }
    [data-now-loading='closed'] .chart,
    [data-now-loading='closed-failed'] .chart {
      --band: 130px;
      block-size: 207.9px;
    }
  }
  @media (max-width: 699px) {
    .headline {
      block-size: 70.9px;
    }
    .headline-line {
      inline-size: 100%;
    }
    .headline-second {
      display: block;
      inline-size: 100%;
    }
    .source-wide {
      display: none;
    }
    .source-narrow {
      display: block;
    }
    .source {
      block-size: 54.2px;
    }
    /* The stack trace's description is two lines on a phone, and a failed run's message wraps. */
    .stack {
      block-size: 180.9px;
    }
    [data-now-loading='closed'] .result {
      block-size: 297.8px;
    }
    [data-now-loading='closed-failed'] .result {
      block-size: 421.6px;
    }
  }
  @media (max-width: 480px) {
    [data-now-loading='closed'] .chart,
    [data-now-loading='closed-failed'] .chart {
      block-size: 199.4px;
    }
    @media (pointer: coarse) {
      [data-now-loading='closed'] .chart,
      [data-now-loading='closed-failed'] .chart {
        block-size: 239.4px;
      }
    }
  }
  .rail {
    display: grid;
    gap: var(--cinder-space-8);
    align-content: start;
    min-inline-size: 0;
  }
  .group {
    overflow: hidden;
    display: grid;
    gap: var(--cinder-space-3);
    align-content: start;
  }
  .group.run {
    block-size: 88.1px;
  }
  .group.queue {
    block-size: 238.5px;
  }
  .group.versioning {
    block-size: 179.8px;
  }
  [data-now-loading='closed'] .group.versioning,
  [data-now-loading='closed-failed'] .group.versioning {
    block-size: 146.8px;
  }
  .facts-rows {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .fact {
    display: grid;
    gap: var(--cinder-space-1);
  }
  /* The facts live in the disclosure below 1100px, which is one closed bar. */
  .below {
    display: none;
  }
  @media (max-width: 1100px) {
    .below {
      display: block;
    }
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
    .rail {
      display: none;
    }
  }
</style>

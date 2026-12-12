<script lang="ts">
  // The loading state of the History page. The frame above it is real, so this draws only the body,
  // block for block in the shape of what is coming: the bar, then the log with one placeholder row
  // for each event the page will draw (the run's own count, from its description, up to the first
  // page), each row holding the height a loaded row takes, so nothing moves when the events arrive.
  // The wide table and the phone list are both here and the stylesheet picks one, so the server's
  // first paint is already right.
  import { Skeleton } from '@lostgradient/cinder';

  let {
    rows,
    more,
    lens,
  }: {
    /** How many events the log will hold. */
    rows: number;
    /** The run holds more events than the first page, so the log ends in a footer. */
    more: boolean;
    lens: 'log' | 'timeline';
  } = $props();
</script>

<div class="shape" data-history-loading={lens}>
  <Skeleton
    stillLoadingAfter={10000}
    stillLoadingLabel="Still loading the History. This is taking longer than usual."
  >
    <div class="page">
      <div class="bar" data-shape-block="bar">
        <div class="lens"><Skeleton height="100%" width="100%" /></div>
        {#if lens === 'log'}
          <div class="toggle"><Skeleton height="1.25rem" width="100%" /></div>
        {/if}
        <div class="facts">
          <Skeleton height="1rem" width="5rem" />
          <Skeleton height="1.25rem" width="11rem" />
        </div>
      </div>
      <div class="log" data-shape-block="log">
        {#if lens === 'timeline'}
          <div class="chart"><Skeleton height="100%" width="100%" /></div>
        {:else}
          <div class="wide">
            <div class="head"><Skeleton height="1rem" width="100%" /></div>
            {#each { length: rows } as _, row (row)}
              <div class="row">
                <Skeleton height="1rem" width={row % 2 ? '70%' : '90%'} />
              </div>
            {/each}
          </div>
          <div class="narrow">
            {#each { length: rows } as _, row (row)}
              <div class="item">
                <Skeleton height="2.25rem" width={row % 2 ? '80%' : '95%'} />
              </div>
            {/each}
          </div>
          {#if more}<div class="foot">
              <Skeleton height="1rem" width="9rem" />
            </div>{/if}
        {/if}
      </div>
    </div>
  </Skeleton>
</div>

<style>
  .page {
    display: grid;
    gap: var(--cinder-space-6);
    min-inline-size: 0;
    --history-chart-region: 16rem;
  }
  /* A touch screen adds a line under the chart (Tap a bar for its name and event), and packs bars
     by the 24px their targets take, so its region is taller by that much. */
  @media (pointer: coarse) {
    .page {
      --history-chart-region: 18rem;
    }
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3) var(--cinder-space-5);
    align-items: center;
  }
  /* Each part of the bar is the size of the control it stands for, measured on the loaded page: the
     lens, the Workflow tasks switch with its label (44px tall under a touch), and the count line. */
  .lens {
    inline-size: 159.7px;
    block-size: 32px;
  }
  .toggle {
    inline-size: 128.2px;
    block-size: 24px;
    display: flex;
    align-items: center;
  }
  .facts {
    display: flex;
    flex: 1 1 14rem;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-5);
    align-items: center;
    justify-content: space-between;
    block-size: 18px;
  }
  .log {
    min-inline-size: 0;
    overflow: hidden;
  }
  /* Each row holds the height a loaded row takes, measured on the loaded page at 390, 768 and 1280
     (a spec measures the whole block against the loaded one): the table's 1px frame and its header,
     a condensed row (44px where a touch lands) and, on a phone, a two-line list item. */
  .wide {
    border: 1px solid var(--cinder-border-faint);
    border-radius: var(--cinder-radius-md);
  }
  .head {
    block-size: 27px;
    display: flex;
    align-items: center;
    padding-inline: var(--cinder-space-3);
  }
  .row {
    block-size: 28.5px;
    display: flex;
    align-items: center;
    padding-inline: var(--cinder-space-3);
  }
  .item {
    block-size: 60.91px;
    display: flex;
    align-items: center;
  }
  /* The loaded timeline's chart and legend share a region of this size (the page sets the same two
     sizes), so the chart that arrives fits where the placeholder was. */
  .chart {
    block-size: var(--history-chart-region);
  }
  .foot {
    block-size: 65px;
    display: flex;
    align-items: center;
  }
  .narrow {
    display: none;
  }
  @media (max-width: 639px) {
    .wide {
      display: none;
    }
    .narrow {
      display: block;
    }
  }
</style>

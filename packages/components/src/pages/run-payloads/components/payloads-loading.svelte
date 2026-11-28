<script lang="ts">
  // The loading state of the Payloads page. The frame above it is real, so this draws only the
  // body, in the shape of what is coming: the count line, then the list (one row for each payload
  // the run is likely to hold, from the run's length) beside the open payload. Each part is the
  // loaded page's own markup, held in its own metrics with a placeholder laid over it, so it is
  // the loaded size at every width and under a touch. The wide split and the phone list are both
  // here and the stylesheet picks one, so the server's first paint is already right.
  import {
    GroupedList,
    GroupedListItem,
    SelectableRow,
    Skeleton,
    Text,
    VisuallyHidden,
  } from '@lostgradient/cinder';
  import '../../../page-layout.css';
  import type { RecordedPayload } from '../../../lib/run/payload-list.js';
  import PayloadDetail from './payload-detail.svelte';

  let { rows }: { rows: number } = $props();

  // A typical payload: an activity's small JSON input, which draws one line of title and an inspector.
  const sample: RecordedPayload = {
    id: 'sample',
    eventId: '1',
    eventType: 'activity-task-scheduled',
    field: 'input',
    index: 0,
    prefix: 'Input to',
    subject: 'reserveStock',
    kind: 'Input',
    signal: false,
    payload: {},
    bytes: 16,
    reading: {
      state: 'plain',
      encoding: 'json/plain',
      value: { step: 1 },
    },
  };
  const noop = () => undefined;
</script>

<div class="page-layout" data-payloads-loading aria-busy="true">
  <div data-shape-block="heading">
    <div class="hold">
      <div class="held" inert aria-hidden="true">
        <Text variant="h3" as="h2">{rows} payloads in this run</Text>
      </div>
      <div class="cover"><Skeleton height="100%" width="12rem" /></div>
    </div>
  </div>
  <div class="split" data-shape-block="split">
    <div class="wide">
      <nav class="list" inert aria-hidden="true">
        {#each { length: rows } as _, row (row)}
          <!-- Each row is the loaded row's own markup with its own placeholder over it. -->
          <div class="hold">
            <div class="held">
              <SelectableRow density="condensed">
                {#snippet title()}Input to <code>reserveStock</code>{/snippet}
                {#snippet description()}Event <code>#{row + 1}</code>{/snippet}
              </SelectableRow>
            </div>
            <div class="cover"><Skeleton height="100%" width="100%" /></div>
          </div>
        {/each}
      </nav>
    </div>
    <div class="hold narrow">
      <div class="held" inert aria-hidden="true">
        <GroupedList aria-label="Loading payloads">
          {#each { length: rows } as _, row (row)}
            <GroupedListItem chevron>
              {#snippet title()}Input to <code>reserveStock</code>{/snippet}
              {#snippet subtitle()}Event <code>#{row + 1}</code>{/snippet}
            </GroupedListItem>
          {/each}
        </GroupedList>
      </div>
      <div class="cover"><Skeleton height="100%" width="100%" /></div>
    </div>
    <div class="hold detail">
      <div class="held" inert aria-hidden="true">
        <PayloadDetail
          payload={sample}
          attempt={undefined}
          verdict={undefined}
          eventHref={undefined}
          ondecode={noop}
          onhide={noop}
        >
          {#snippet heading()}Input to <code>reserveStock</code>{/snippet}
        </PayloadDetail>
      </div>
      <div class="cover"><Skeleton height="100%" width="100%" /></div>
    </div>
  </div>
  <!-- Last, so it takes no part in the column's rhythm. -->
  <VisuallyHidden>Loading payloads</VisuallyHidden>
</div>

<style>
  .hold {
    position: relative;
    min-inline-size: 0;
  }
  .held {
    visibility: hidden;
  }
  .list {
    display: grid;
    gap: var(--cinder-space-1);
  }
  .cover {
    position: absolute;
    inset: 0;
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 17rem) minmax(0, 1fr);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .narrow {
    display: none;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  @media (max-width: 899px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
    .wide,
    .detail {
      display: none;
    }
    .narrow {
      display: block;
    }
  }
</style>

<script lang="ts">
  import { AttemptsIndicator, Badge, Button, DescriptionList, PageHeader, PayloadInspector, Section, Spotlight, StatusDot, Timeline } from '@lostgradient/cinder';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { taskQueueHref } from '../links';
  import { samplePlan } from '../sample-plans';
  import { deepLink } from '../state.svelte';

  // Every one of these actions is reviewed first. A retrying activity can be cancelled, terminated or reset; only a closed one can be deleted.
  const operations = { cancel: 'standalone-activity.cancel', terminate: 'standalone-activity.terminate', reset: 'standalone-activity.reset', delete: 'standalone-activity.delete' } as const;
  type Action = keyof typeof operations;
  const requested = deepLink.parameters.review as Action | undefined;
  let reviewing = $state<Action | null>(requested && requested in operations ? requested : null);
</script>

<PageHeader headingLevel={1} title="resize-image-42" description="A standalone activity, started without a workflow. Example.">
  {#snippet status()}<StatusDot status="pending" label="Retrying" labelVisible />{/snippet}
</PageHeader>

<div class="actions" role="group" aria-label="Actions on resize-image-42">
  <ReviewOpener label="Review cancel" active={reviewing === 'cancel'} activeLabel="Cancel under review" onclick={() => (reviewing = 'cancel')} />
  <ReviewOpener label="Review terminate" active={reviewing === 'terminate'} activeLabel="Terminate under review" onclick={() => (reviewing = 'terminate')} />
  <ReviewOpener label="Review reset" active={reviewing === 'reset'} activeLabel="Reset under review" onclick={() => (reviewing = 'reset')} />
  <ReviewOpener label="Review delete" active={reviewing === 'delete'} activeLabel="Delete under review" onclick={() => (reviewing = 'delete')} />
</div>


{#if reviewing}
  {#key reviewing}<PlanReview prepare={(generation) => samplePlan(operations[reviewing ?? 'cancel'], 'resize-image-42', { generation })} onclose={() => (reviewing = null)} />{/key}
{/if}

<div class="detail">
  <div class="content">
    <Spotlight value="Attempt 3 of 5 starts in 8 s" status="warning" statusLabel="Retrying">
      {#snippet caveat()}Last error: "image service returned 503"{/snippet}
    </Spotlight>
    <div class="row"><AttemptsIndicator made={2} allowed={5} /> 2 of 5 attempts used</div>
    <Section title="Input and result" level={2}>
      <div class="io">
        <PayloadInspector label="Input" value={{ source: 's3://media-uploads/originals/42.png', width: 640, format: 'webp', quality: 80 }} />
        <!-- PayloadInspector draws an empty value as a bare line, so a result that isn't in yet gets a
             card of the same shape, keeping input and result side by side as a pair. -->
        <section class="pending" aria-label="Result">
          <header><strong>Result</strong> <Badge size="sm" variant="warning">Not yet</Badge></header>
          <p>Attempt 3 starts in 8 s. The result appears here when an attempt succeeds.</p>
        </section>
      </div>
    </Section>
    <Section title="Attempts" level={2}>
      <Timeline
        label="Attempts"
        variant="list"
        entries={[
          { id: 'a2', datetime: '2026-11-20T21:33:10Z', timestamp: '9:33 PM', title: 'Attempt 2 failed: image service returned 503', tone: 'danger' },
          { id: 'a1', datetime: '2026-11-20T21:31:02Z', timestamp: '9:31 PM', title: 'Attempt 1 failed: image service returned 503', tone: 'danger' },
        ]}
      />
    </Section>
  </div>
  <aside class="rail" aria-label="Activity details">
    <DescriptionList
      stack
      items={[
        { term: 'Activity type', definition: { type: 'code', value: 'resizeImage' } },
        { term: 'Task queue', definition: { type: 'code', value: 'media' }, href: taskQueueHref('media') },
        { term: 'Started', definition: 'Today at 9:31 PM' },
        { term: 'Retry policy', definition: 'Up to 5 attempts, backoff doubling from 1 s' },
        { term: 'Schedule-to-close timeout', definition: '10 min' },
      ]}
    />
  </aside>
</div>

<style>
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  /* Input beside result, so what went in and what came out read together; they stack when narrow. */
  .io { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--cinder-space-4); align-items: start; }
  .pending { border: 1px solid var(--cinder-border-muted); border-radius: var(--cinder-radius-lg); background: var(--cinder-surface); }
  .pending header { display: flex; gap: var(--cinder-space-2); align-items: center; padding: var(--cinder-space-2) var(--cinder-space-3); border-block-end: 1px solid var(--cinder-border-muted); font-size: var(--cinder-text-sm); min-block-size: 2.75rem; }
  .pending p { margin: 0; padding: var(--cinder-space-3); color: var(--cinder-text-muted); }
  .row { display: flex; gap: var(--cinder-space-2); align-items: center; }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
  .actions { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-3); align-items: center; }
</style>

<script lang="ts">
  import { Button, DescriptionList, PageHeader, PayloadInspector, Section, Spotlight, StatusDot, Text, Timeline } from '@lostgradient/cinder';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { href, namespaceHref, taskQueueHref } from '../links';
  import { samplePlan } from '../sample-plans';
  import { deepLink } from '../state.svelte';

  // Cancel, terminate and delete are all reviewed. This operation has completed, so only deleting it still applies.
  let reviewing = $state<'delete' | null>(deepLink.parameters.review === 'delete' ? 'delete' : null);
</script>

<PageHeader headingLevel={1} title="charge-7781" description="A standalone Nexus operation on the payments endpoint. Example.">
  {#snippet status()}<StatusDot status="success" label="Completed" labelVisible />{/snippet}
</PageHeader>

<div class="actions" role="group" aria-label="Actions on charge-7781">
  <Button variant="secondary" size="sm" label="Cancel" disabled />
  <Button variant="secondary" size="sm" label="Terminate" disabled />
  <ReviewOpener label="Review delete" active={reviewing === 'delete'} activeLabel="Delete under review" onclick={() => (reviewing = 'delete')} />
</div>


<Text variant="caption" as="p">It has completed, so there is nothing left to cancel or terminate. Deleting it removes its record.</Text>

{#if reviewing}
  <PlanReview prepare={(generation) => samplePlan('standalone-nexus.delete', 'charge-7781', { generation })} onclose={() => (reviewing = null)} />
{/if}

<div class="detail">
  <div class="content">
    <Spotlight value="Completed in 1.4 s" status="success" statusLabel="Completed" />
    <Section title="Input and result" level={2}>
      <div class="io">
        <PayloadInspector label="Input" value={{ orderId: 'ord-7781', amount: 4200, currency: 'USD' }} />
        <PayloadInspector label="Result" value={{ chargeId: 'ch_7781', status: 'captured' }} />
      </div>
    </Section>
    <Section title="History" level={2}>
      <Timeline
        label="Operation history"
        variant="list"
        entries={[
          { id: 'n3', datetime: '2026-11-20T21:12:03Z', timestamp: '9:12 PM', title: 'Completed', tone: 'success' },
          { id: 'n2', datetime: '2026-11-20T21:12:02Z', timestamp: '9:12 PM', title: 'Handler started the operation' },
          { id: 'n1', datetime: '2026-11-20T21:12:01Z', timestamp: '9:12 PM', title: 'Scheduled' },
        ]}
      />
    </Section>
  </div>
  <aside class="rail" aria-label="Operation details">
    <DescriptionList
      stack
      items={[
        { term: 'Endpoint', definition: { type: 'code', value: 'payments' }, href: href('nexus-endpoints', { endpoint: 'payments' }) },
        { term: 'Service and operation', definition: { type: 'code', value: 'payments.charge' } },
        { term: 'Namespace', definition: { type: 'code', value: 'payments' }, href: namespaceHref('payments') },
        { term: 'Task queue', definition: { type: 'code', value: 'payments-nexus' }, href: taskQueueHref('payments-nexus') },
        { term: 'Callback', definition: { type: 'empty', label: 'None, started directly' } },
      ]}
    />
  </aside>
</div>

<style>
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); gap: var(--cinder-space-7); align-items: start; }
  /* Input beside result, so what went in and what came out read together; they stack when narrow. */
  .io { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--cinder-space-4); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
  .actions { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
</style>

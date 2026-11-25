<script lang="ts">
  // The reviewed delete of one endpoint: `plan.prepare`, `plan.show`, a two-press confirmation and
  // `plan.apply`. Applying sends the version that was reviewed, so Temporal itself refuses the
  // delete when the endpoint changed since, which the review words as a changed state.
  import { getTemporalTransport } from 'temporal-svelte';
  import AfterApply from './after-apply.svelte';
  import PlanReview from '../../../components/plan-review.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import {
    describeOperationPlan,
    type FactItem,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { createDirectDispatch } from '../../../resources/direct-dispatch.svelte.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import type { OperationPlan } from 'temporal-web';
  import { deleteEndpoint, type NexusEndpoint } from '../operations.js';

  let {
    endpoint,
    stillListed,
    onclose,
    onapplied,
  }: {
    endpoint: Pick<NexusEndpoint, 'id' | 'name' | 'version'>;
    /** Whether the list read after the apply still names this endpoint; `undefined` until it is read. */
    stillListed: () => boolean | undefined;
    onclose: () => void;
    /** Called once the apply is observed, so the page reads the list again. */
    onapplied: () => Promise<void>;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const directDispatch = createDirectDispatch({
    transport,
    scope: () => host().scope,
    operation: deleteEndpoint,
    input: () => ({ endpointId: endpoint.id, version: endpoint.version }),
  });
  $effect(() => directDispatch.activate());

  const driver = $derived(
    operationPlanDriver({
      request: {
        operation: 'nexus-endpoint.delete',
        input: { endpointId: endpoint.id, version: endpoint.version },
      },
    }),
  );

  function describe(plan: OperationPlan): PlanFacts {
    const facts = describeOperationPlan(plan);
    const evidence: FactItem[] = [
      {
        term: 'Resource',
        definition: { type: 'code', value: `Nexus endpoint ${endpoint.name}` },
      },
      {
        term: 'Version',
        definition: `v${endpoint.version}, the version you reviewed`,
      },
      { term: 'Endpoint ID', definition: { type: 'code', value: endpoint.id } },
    ];
    return {
      ...facts,
      items: [...facts.items.slice(0, 1), ...evidence, ...facts.items.slice(1)],
    };
  }
</script>

{#key endpoint.id + endpoint.version}
  <PlanReview
    {driver}
    {describe}
    direct={directDispatch.direct}
    {onclose}
    copy={{
      title: 'Delete Nexus endpoint',
      resource: endpoint.name,
      action: 'Delete endpoint',
      operation: 'nexus-endpoint.delete',
      effects: ['Removes the endpoint. Calls to it fail from then on.'],
      observed: {
        label: 'Seen in Temporal',
        detail: `Temporal no longer lists ${endpoint.name}`,
      },
      nativeRecheck: true,
    }}
  >
    {#snippet afterApply()}
      <AfterApply name={endpoint.name} {stillListed} {onapplied} />
    {/snippet}
  </PlanReview>
{/key}

<script lang="ts">
  // The reviewed removal of one peer: `plan.prepare`, `plan.show`, a two-press confirmation and
  // `plan.apply`. The host re-reads the cluster and refuses a plan for the cluster it is connected to.
  import type { OperationPlan } from 'temporal-web';
  import AfterApply from './after-apply.svelte';
  import PlanReview from '../../../components/plan-review.svelte';
  import {
    describeOperationPlan,
    type FactItem,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import type { Cluster } from '../operations.js';

  let {
    cluster,
    stillListed,
    onclose,
    onapplied,
  }: {
    cluster: Pick<Cluster, 'name' | 'connectionEnabled'>;
    /** Whether the list read after the apply still names this cluster; `undefined` until it is read. */
    stillListed: () => boolean | undefined;
    onclose: () => void;
    /** Called once the apply is observed, so the page reads the list again. */
    onapplied: () => Promise<void>;
  } = $props();

  const driver = $derived(
    operationPlanDriver({
      request: {
        operation: 'cluster.remove',
        input: { clusterName: cluster.name },
      },
    }),
  );

  function describe(plan: OperationPlan): PlanFacts {
    const facts = describeOperationPlan(plan);
    const evidence: FactItem[] = [
      {
        term: 'Resource',
        definition: {
          type: 'code',
          value: `cluster connection ${cluster.name}`,
        },
      },
      {
        term: 'State',
        definition: cluster.connectionEnabled ? 'Connected' : 'Disconnected',
      },
    ];
    return {
      ...facts,
      items: [...facts.items.slice(0, 1), ...evidence, ...facts.items.slice(1)],
    };
  }
</script>

{#key cluster.name}
  <PlanReview
    {driver}
    {describe}
    {onclose}
    copy={{
      title: `Remove cluster ${cluster.name}`,
      action: 'Remove cluster',
      operation: 'cluster.remove',
      effects: [
        'Removes the connection. Replication to and from that cluster stops.',
      ],
      observed: {
        label: 'Seen in Temporal',
        detail: `Temporal no longer lists ${cluster.name}`,
      },
    }}
  >
    {#snippet afterApply()}
      <AfterApply name={cluster.name} {stillListed} {onapplied} />
    {/snippet}
  </PlanReview>
{/key}

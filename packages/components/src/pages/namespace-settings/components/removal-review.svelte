<script lang="ts">
  // The reviewed removal of a search attribute or of a workflow rule: `plan.prepare`, `plan.show`,
  // a two-press confirmation and `plan.apply`. There is no direct path: a removal starts from a
  // plan whatever the host allows, so a plan-required host changes nothing here.
  import type { OperationPlan } from 'sempiternal-web';
  import PlanReview from '../../../components/plan-review.svelte';
  import {
    describeOperationPlan,
    withTargetFacts,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import {
    deleteRuleRequest,
    removeAttributeRequest,
  } from '../lib/settings-requests.js';
  import AfterRemoval from './after-removal.svelte';

  let {
    kind,
    namespace,
    id,
    type,
    stillThere,
    onclose,
    onapplied,
  }: {
    kind: 'attribute' | 'rule';
    namespace: string;
    /** The attribute's name or the rule's id. */
    id: string;
    /** For an attribute: its type, as the server reports it. */
    type: string;
    stillThere: () => boolean;
    onclose: (applied: boolean) => void;
    onapplied: () => Promise<void>;
  } = $props();

  const request = $derived(
    kind === 'attribute'
      ? removeAttributeRequest(namespace, id)
      : deleteRuleRequest(namespace, id),
  );
  const driver = $derived(operationPlanDriver({ request }));

  function describe(plan: OperationPlan): PlanFacts {
    return withTargetFacts(
      describeOperationPlan(plan),
      kind === 'attribute' ? [{ term: 'Type', definition: type }] : [],
    );
  }
</script>

{#key `${kind}:${id}`}
  <PlanReview
    {driver}
    {describe}
    {onclose}
    besideFrom={1100}
    copy={kind === 'attribute'
      ? {
          title: 'Remove search attribute',
          resource: id,
          action: 'Remove search attribute',
          operation: 'namespace.remove-search-attributes',
          effects: [
            `Removes ${id} from the namespace, so a query that names it stops working.`,
            'This cannot be undone.',
          ],
          observed: {
            label: 'Seen in Temporal',
            detail: `Temporal no longer lists ${id}`,
          },
        }
      : {
          title: 'Delete workflow rule',
          resource: id,
          action: 'Delete workflow rule',
          operation: 'workflow-rule.delete',
          effects: [
            `Removes ${id}, so it no longer acts on activities in the namespace.`,
            'This cannot be undone.',
          ],
          observed: {
            label: 'Seen in Temporal',
            detail: `Temporal no longer lists ${id}`,
          },
        }}
  >
    {#snippet afterApply()}
      <AfterRemoval
        name={id}
        noun={kind === 'attribute' ? 'search attribute' : 'workflow rule'}
        {stillThere}
        {onapplied}
      />
    {/snippet}
  </PlanReview>
{/key}

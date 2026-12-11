<script lang="ts">
  // The reviewed action on one standalone Nexus operation: `plan.prepare`, `plan.show`, a two-press
  // confirmation and `plan.apply`, with the host's direct path beside it when the host allows one.
  // The host re-reads the operation before it applies and refuses a plan whose operation is no
  // longer open (or, for a delete, no longer closed).
  import type { OperationPlan } from 'sempiternal-web';
  import AfterApply from './after-apply.svelte';
  import PlanReview from '../../../components/plan-review.svelte';
  import {
    describeOperationPlan,
    type FactItem,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import {
    actionCopy,
    actionRequest,
    type ActionTarget,
  } from '../lib/actions.js';
  import { operationPhase, phaseLooks } from '../lib/operation-facts.js';
  import type { OperationAction, OperationDescription } from '../operations.js';

  let {
    action,
    target,
    requestId,
    reviewed,
    direct,
    current,
    onclose,
    onapplied,
  }: {
    action: OperationAction;
    target: ActionTarget;
    /** Made once when the review opened, so a plan and a direct call carry the same id. */
    requestId: string;
    /** The description the review was opened from, kept as it was when reviewed. */
    reviewed: OperationDescription;
    direct?: {
      dispatch: 'direct' | 'review-plan-required';
      run: () => Promise<unknown>;
    };
    /** What Temporal shows after the apply; `undefined` until the description is read again. */
    current: () => OperationDescription | 'gone' | undefined;
    onclose: () => void;
    /** Called once the apply is observed, so the page reads the operation again. */
    onapplied: () => Promise<void>;
  } = $props();

  const copy = $derived(actionCopy(action, target.operationId));
  const driver = $derived(
    operationPlanDriver({ request: actionRequest(action, target, requestId) }),
  );

  function describe(plan: OperationPlan): PlanFacts {
    const facts = describeOperationPlan(plan);
    const evidence: FactItem[] = [
      {
        term: 'Resource',
        definition: {
          type: 'code',
          value: `standalone Nexus operation ${target.operationId}`,
        },
      },
      { term: 'Run ID', definition: { type: 'code', value: target.runId } },
      {
        term: 'State you reviewed',
        definition: phaseLooks[operationPhase(reviewed.info)].word,
      },
    ];
    return {
      ...facts,
      items: [...facts.items.slice(0, 1), ...evidence, ...facts.items.slice(1)],
    };
  }
</script>

{#key `${action}-${requestId}`}
  <PlanReview
    {driver}
    {describe}
    {direct}
    {onclose}
    copy={{
      title: copy.title,
      resource: target.operationId,
      action: copy.action,
      operation: copy.operation,
      effects: copy.effects,
      observed: copy.observed,
    }}
  >
    {#snippet afterApply()}
      <AfterApply {action} {current} {onapplied} />
    {/snippet}
  </PlanReview>
{/key}

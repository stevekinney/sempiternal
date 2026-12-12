<script lang="ts">
  // The review of a reset, a cancellation, a termination or a deletion: the shared `PlanReview`
  // drawer, fed this run's request. A reset goes through `workflow.reset-plan` and
  // `workflow.apply-reset-plan`; the others through `plan.prepare` and `plan.apply`. Where the host
  // also runs the call without a review, the drawer offers that path beside the reviewed one, and
  // a plan-only host removes it. The drawer is drawn only while a review is open, and a review stays
  // open through the change its own apply makes to the run.
  import type { OperationPlan, ResetPlan } from 'sempiternal-web';
  import PlanReview from '../../../components/plan-review.svelte';
  import {
    describeOperationPlan,
    type FactItem,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { localTime } from '../../../lib/time.js';
  import {
    operationPlanDriver,
    resetPlanDriver,
  } from '../../../resources/plan-driver.js';
  import { requestReason } from '../lib/actions.js';
  import { boundaryWords, effectsOf, rerunWord } from '../lib/reset.js';
  import { getActionsModel, type Review } from '../model.svelte.js';
  import {
    cancelWorkflow,
    deleteWorkflow,
    resetWorkflow,
    terminateWorkflow,
  } from '../operations.js';
  import AfterApply from './after-apply.svelte';

  let { review }: { review: Review } = $props();

  const model = getActionsModel();
  const execution = $derived(model.execution);
  const id = $derived(execution.workflowId);

  const kindOf = (operation: string) => model.kindOf(operation);
  /** Where the host also runs the call without a review, or only from a plan. */
  function dispatchOf(operation: string) {
    const kind = kindOf(operation);
    return kind === 'plan-required'
      ? ('review-plan-required' as const)
      : kind === 'available' || kind === 'preview'
        ? ('direct' as const)
        : undefined;
  }

  const input = $derived.by(() => {
    switch (review.action) {
      case 'cancel':
        return {
          execution,
          requestId: review.requestId,
          reason: requestReason,
        };
      case 'terminate':
        return { execution, reason: requestReason };
      case 'delete':
        return { execution };
      case 'reset':
        return {
          execution,
          requestId: review.requestId,
          reason: requestReason,
          workflowTaskFinishEventId: review.boundaryEventId ?? '1',
        };
    }
  });

  const direct = $derived.by(() => {
    const operation = {
      cancel: cancelWorkflow,
      terminate: terminateWorkflow,
      delete: deleteWorkflow,
      reset: resetWorkflow,
    }[review.action];
    const dispatch = dispatchOf(operation.descriptor.id);
    if (dispatch === undefined) return undefined;
    return {
      dispatch,
      run: () =>
        model.commands.run(
          operation as never,
          input as never,
          operation.reference(input as never, model.transport().context),
        ),
    };
  });

  const operationDriver = $derived(
    review.action === 'cancel'
      ? operationPlanDriver({
          request: {
            operation: 'workflow.request-cancellation',
            input: {
              execution,
              requestId: review.requestId,
              reason: requestReason,
            },
          },
        })
      : review.action === 'terminate'
        ? operationPlanDriver({
            request: {
              operation: 'workflow.terminate',
              input: { execution, reason: requestReason },
            },
          })
        : operationPlanDriver({
            request: { operation: 'workflow.delete', input: { execution } },
          }),
  );
  const resetDriver = $derived(
    resetPlanDriver({
      execution,
      requestId: review.requestId,
      reason: requestReason,
      workflowTaskFinishEventId: review.boundaryEventId ?? '1',
    }),
  );

  const stateOf = (status: string) =>
    status.charAt(0).toUpperCase() + status.slice(1).replace(/-/g, ' ');

  function describeOperation(plan: OperationPlan): PlanFacts {
    const facts = describeOperationPlan(plan);
    const evidence: FactItem[] = [
      { term: 'Run ID', definition: { type: 'code', value: execution.runId } },
      {
        term: 'State you reviewed',
        definition: review.reviewed.closed
          ? 'Closed'
          : review.reviewed.paused
            ? 'Paused'
            : 'Running',
      },
    ];
    return { ...facts, items: [...evidence, ...facts.items] };
  }

  function describeReset(plan: ResetPlan): PlanFacts {
    const { prepared } = plan;
    return {
      items: [
        {
          term: 'Run ID',
          definition: { type: 'code', value: prepared.source.runId },
        },
        { term: 'State', definition: stateOf(prepared.currentStatus) },
        {
          term: 'Reset after',
          definition: `Event #${prepared.boundary.eventId}, ${boundaryWords(prepared.boundary.eventType)}`,
        },
        {
          term: 'Prepared',
          definition: `${localTime(prepared.observedAt)}, expires ${localTime(plan.expiresAt)}`,
        },
      ],
      digest: plan.digest,
      guaranteed: prepared.guaranteed,
      unknown: prepared.unknown,
    };
  }

  const effects = $derived(
    review.boundaryEventId === undefined
      ? undefined
      : effectsOf(review.boundaryEventId, model.events),
  );
  // What the History was read to say: a count of all the events only once it was read to its end,
  // and what runs again only from events that were read.
  const keptWords = $derived(
    model.historyComplete
      ? `${effects?.kept ?? 0} of ${model.historyLength} events`
      : `${effects?.kept ?? 0} events`,
  );
  const rerunWords = $derived(
    model.historyFailure !== undefined
      ? 'What runs again is not known: the History could not be read.'
      : effects !== undefined && effects.rerun.length > 0
        ? `Runs again: ${effects.rerun.map((work) => `${rerunWord(work.kind).toLowerCase()} ${work.name}`).join(', ')}.`
        : model.historyComplete
          ? 'Nothing is run again.'
          : 'Nothing is run again in the part of the History that was read.',
  );
  const tail = $derived(`…${execution.runId.slice(-6)}`);
  const copy = $derived.by(() => {
    switch (review.action) {
      case 'cancel':
        return {
          title: 'Request cancellation of',
          action: 'Request cancellation',
          operation: cancelWorkflow.descriptor.id,
          effects: [
            "Records a cancellation request in the History. The workflow's code sees it at its next await and decides what to do.",
          ],
          observed:
            review.reviewed.workers === 'polling'
              ? {
                  label: 'Seen in history',
                  detail:
                    'Temporal shows a cancellation request, then a workflow task after it',
                }
              : {
                  label: 'Recorded in history',
                  detail:
                    'Temporal shows the request. No worker is polling, so the workflow has not started to stop',
                },
        };
      case 'terminate':
        return {
          title: 'Terminate',
          action: 'Terminate',
          operation: terminateWorkflow.descriptor.id,
          effects: [
            "Closes the run at once. The workflow's code is not told, and open activities and child workflows are left to their own timeouts and parent-close policies.",
          ],
          observed: {
            label: 'Seen in Temporal',
            detail: 'Temporal shows the run as Terminated',
          },
        };
      case 'delete':
        return {
          title: 'Delete',
          action: 'Delete',
          operation: deleteWorkflow.descriptor.id,
          effects: ['Removes this run and its history. This cannot be undone.'],
          observed: {
            label: 'Seen in Temporal',
            detail: 'Temporal no longer finds this run',
          },
        };
      case 'reset':
        return {
          title: 'Reset',
          action: 'Reset',
          operation: resetWorkflow.descriptor.id,
          reset: true,
          effects: [
            `Starts a new run whose history is kept up to the event before #${review.boundaryEventId ?? ''} (${keptWords}).`,
            rerunWords,
            review.reviewed.closed
              ? `The closed run ${tail} is left as it is.`
              : `The current run ${tail} is terminated by the reset.`,
          ],
          observed: {
            label: 'Seen in Temporal',
            detail: 'Temporal names the new run this reset started',
          },
        };
    }
  });
</script>

{#if review.action === 'reset'}
  <PlanReview
    driver={resetDriver}
    describe={describeReset}
    {direct}
    onclose={() => model.closeReview()}
    copy={{ ...copy, resource: id }}
  >
    {#snippet afterApply()}<AfterApply performed={review.action} />{/snippet}
  </PlanReview>
{:else}
  <PlanReview
    driver={operationDriver}
    describe={describeOperation}
    {direct}
    onclose={() => model.closeReview()}
    copy={{ ...copy, resource: id }}
  >
    {#snippet afterApply()}<AfterApply performed={review.action} />{/snippet}
  </PlanReview>
{/if}

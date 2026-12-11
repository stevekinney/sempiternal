<script lang="ts">
  // The reviewed action on one schedule: `plan.prepare`, `plan.show`, a two-press confirmation and
  // `plan.apply`. Trigger, Pause, Resume and Backfill send `schedule.patch`, and Delete sends
  // `schedule.delete`. The review sits beside the page from 1100px, so there is no scrim at 1280.
  // Only the delete takes the danger face: the others start or change something.
  import { Link, Text } from '@lostgradient/cinder';
  import type { OperationPlan } from 'sempiternal-web';
  import PlanReview from '../../../components/plan-review.svelte';
  import {
    describeOperationPlan,
    type FactItem,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import AfterApply from './after-apply.svelte';
  import { utcStamp } from '../lib/schedule-facts.js';
  import {
    preparedText,
    reviewCopy,
    windowText,
    type ReviewKind,
  } from '../lib/schedule-requests.js';

  let {
    kind,
    request,
    scheduleId,
    paused,
    overlap,
    nextAt,
    openRuns,
    openRunsHref,
    backfill,
    direct,
    onclose,
    onapplied,
    report,
  }: {
    kind: ReviewKind;
    /** The exact `plan.prepare` request, made once when the review opened. */
    request: OperationPlan['request'];
    scheduleId: string;
    paused: boolean;
    overlap: string;
    /** The next run the page shows, or `undefined` when none is known. */
    nextAt: number | undefined;
    openRuns: number;
    openRunsHref: string | undefined;
    /** For a backfill: the window and what it is estimated to start. */
    backfill?: {
      start: number;
      end: number;
      overlap: string;
      times: number[];
    };
    direct?: {
      dispatch: 'direct' | 'review-plan-required';
      run: () => Promise<unknown>;
    };
    onclose: (applied: boolean) => void;
    onapplied: () => Promise<void>;
    report: () => string | undefined;
  } = $props();

  const copy = $derived(reviewCopy(kind, { paused, overlap }));
  const driver = $derived(operationPlanDriver({ request }));

  function describe(plan: OperationPlan): PlanFacts {
    const facts = describeOperationPlan(plan);
    const prepared: FactItem = {
      term: 'Prepared',
      definition: preparedText(plan),
    };
    let evidence: FactItem[] = [];
    if (kind === 'delete') {
      evidence = [
        {
          term: 'Open runs',
          definition:
            openRuns > 0 ? `${openRuns} started by it` : 'None started by it',
        },
        {
          term: 'Next run',
          definition: paused
            ? 'None, it is paused'
            : nextAt === undefined
              ? 'Not reported'
              : utcStamp(nextAt),
        },
      ];
    } else if (kind === 'backfill' && backfill !== undefined) {
      const estimated =
        plan.preconditions.find(
          (precondition) => precondition.estimatedActions !== undefined,
        )?.estimatedActions ?? backfill.times.length;
      const first = backfill.times[0];
      const last = backfill.times[backfill.times.length - 1];
      evidence = [
        {
          term: 'Window',
          definition: windowText(backfill.start, backfill.end),
        },
        { term: 'Overlap policy', definition: backfill.overlap },
        { term: 'Estimated actions', definition: String(estimated) },
        {
          term: 'First estimated',
          definition: first === undefined ? 'None' : utcStamp(first),
        },
        {
          term: 'Last estimated',
          definition: last === undefined ? 'None' : utcStamp(last),
        },
      ];
    } else {
      evidence = [
        {
          term: 'State you reviewed',
          definition: paused
            ? 'Paused'
            : nextAt === undefined
              ? 'Active'
              : `Active, next run ${utcStamp(nextAt)}`,
        },
      ];
    }
    return { ...facts, items: [...evidence, prepared] };
  }
</script>

{#key `${kind}-${JSON.stringify(request)}`}
  <PlanReview
    {driver}
    {describe}
    {direct}
    {onclose}
    besideFrom={1100}
    destructive={kind === 'delete'}
    copy={{
      title: copy.title,
      resource: scheduleId,
      action: copy.action,
      operation: copy.operation,
      effects: copy.effects,
      observed: copy.observed,
    }}
  >
    {#snippet afterApply()}
      <AfterApply {onapplied} {report} />
    {/snippet}
    {#snippet extra()}
      {#if kind === 'delete' && openRuns > 0 && openRunsHref !== undefined}
        <Text variant="caption" as="p">
          <Link href={openRunsHref} underline="always">
            See the {openRuns} open {openRuns === 1 ? 'run' : 'runs'}
          </Link> before you delete it.
        </Text>
      {/if}
    {/snippet}
  </PlanReview>
{/key}

<script lang="ts" generics="Plan">
  // The review step every plannable action shares: prepare (plan.prepare), look (plan.show), then
  // apply with the digest as the confirmation (plan.apply). A reset has its own contracts and the
  // same shape. A held-back or refused step says why and never offers a retry that could send the
  // original command twice: an unknown outcome is reconciled in the command journal.
  import type { Snippet } from 'svelte';
  import {
    Badge,
    Button,
    Callout,
    DescriptionList,
    InlineLoading,
    Skeleton,
    Steps,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { getTemporalUiHost } from '../host/context.js';
  import { resolveLink } from '../host/links.js';
  import type { PlanFacts } from '../lib/plan-facts.js';
  import type { PlanDriver } from '../resources/plan-driver.js';
  import {
    createPlanResource,
    planErrors,
  } from '../resources/plan-resource.svelte.js';
  import InlineConfirmFlow from './inline-confirm-flow.svelte';

  type Copy = {
    /**
     * The heading's words before the resource, such as `Delete schedule`. The resource follows in
     * monospace, so the heading reads "Delete schedule `nightly-reconcile`".
     */
    title: string;
    /** The resource the plan acts on, such as `nightly-reconcile`. */
    resource: string;
    /** The apply control's label, such as `Delete schedule`. */
    action: string;
    /** The operation being planned, such as `schedule.delete`. */
    operation: string;
    /** What happens if the plan is applied. */
    effects: string[];
    /** What Temporal will show once it has acted, and what that is called. */
    observed: { label: string; detail: string };
    /** True when Temporal itself checks the reviewed version with the command. */
    nativeRecheck?: boolean;
    reset?: boolean;
  };

  let {
    driver,
    describe,
    copy,
    direct,
    onclose,
    afterApply,
    autoPrepare = true,
  }: {
    driver: PlanDriver<Plan>;
    describe: (plan: Plan) => PlanFacts;
    copy: Copy;
    /** Offers the unreviewed path where the host allows it; pass `dispatch: 'review-plan-required'` on a plan-only host. */
    direct?: {
      dispatch: 'direct' | 'review-plan-required';
      run: () => Promise<unknown>;
    };
    onclose?: () => void;
    /** Extra content once Temporal shows the effect, such as a link to the new run. */
    afterApply?: Snippet;
    autoPrepare?: boolean;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const planning = createPlanResource<Plan>({
    transport,
    driver: () => driver,
  });

  let root = $state<HTMLElement>();
  let directState = $state<'idle' | 'sending' | 'sent' | 'forbidden'>('idle');

  $effect(() => {
    if (autoPrepare) void planning.prepare();
    return () => planning.dispose();
  });
  $effect(() => root?.scrollIntoView?.({ block: 'nearest' }));

  const facts = $derived(
    planning.plan === undefined ? undefined : describe(planning.plan),
  );
  const error = $derived(planning.error);
  const expired = $derived(
    error?.message === 'The plan expired during validation.',
  );
  const journalHref = $derived(
    resolveLink(host().links, 'command-journal', {
      connectionId: host().scope.connectionId,
    }),
  );
  const showDirect = $derived(
    direct?.dispatch === 'direct' &&
      directState !== 'forbidden' &&
      directState !== 'sent',
  );
  const directLabel = $derived(copy.reset ? 'reset' : copy.operation);

  /**
   * What an apply verifies, in the order the host does it. The checks are only shown as done when
   * the outcome proves them: a plan that applied passed all five, and a changed state is refused
   * at the comparison, after the digest and the authorization held. Any other refusal, an expired
   * plan included, does not say how far the apply got, so no row claims a check.
   */
  const checks = $derived([
    {
      id: 'digest',
      label: 'Digest matches the reviewed plan',
      description: 'The confirmation you send is the digest above',
    },
    {
      id: 'authorize',
      label: 'Authorization checked again',
      description: 'The host decides again whether you may do this',
    },
    {
      id: 'recheck',
      label: 'Current state compared with the plan',
      description: copy.nativeRecheck
        ? 'The reviewed version goes to Temporal with the command'
        : 'Read just before dispatch',
    },
    { id: 'dispatch', label: 'Sent to Temporal' },
    {
      id: 'observed',
      label: copy.observed.label,
      description: copy.observed.detail,
    },
  ]);
  const checksDone = $derived(
    planning.stage === 'applied'
      ? checks.length
      : planning.stage === 'failed' && error?.message === planErrors.changed
        ? 2
        : 0,
  );
  const showChecks = $derived(
    planning.stage === 'applying' ||
      planning.stage === 'applied' ||
      (planning.stage === 'failed' && error?.message === planErrors.changed),
  );

  async function runDirect() {
    directState = 'sending';
    try {
      await direct?.run();
      directState = 'sent';
    } catch (cause) {
      const detail = (cause as { detail?: { code?: string } }).detail;
      directState = detail?.code === 'FORBIDDEN' ? 'forbidden' : 'idle';
      if (detail?.code !== 'FORBIDDEN') throw cause;
    }
  }
</script>

<section
  class="review"
  aria-labelledby="review-title"
  bind:this={root}
  data-plan-stage={planning.stage}
>
  <header class="head">
    <div class="title">
      <Badge size="sm" variant="neutral">
        {copy.reset ? 'Reset plan' : 'Plan'}
      </Badge>
      <h3 id="review-title">
        {copy.title} <code>{copy.resource}</code>
      </h3>
    </div>
    {#if onclose}
      <Button
        iconOnly
        variant="ghost"
        size="sm"
        label="Close review"
        onclick={onclose}
      >
        {#snippet leadingIcon()}
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        {/snippet}
      </Button>
    {/if}
  </header>

  {#if planning.stage === 'preparing' || planning.stage === 'idle'}
    <InlineLoading
      status="active"
      description="Preparing the plan. Nothing changes yet"
    />
    <Skeleton lines={5} />
  {:else if facts !== undefined}
    <DescriptionList variant="two-column" items={facts.items} />

    {#if facts.liveQuery}
      <Callout variant="warning" title="A live query is not a list of runs">
        Temporal evaluates the query while the batch runs, so runs that begin to
        match later are included, and this review cannot name them.
      </Callout>
    {/if}

    {#if facts.guaranteed?.length || facts.unknown?.length}
      <div class="pair">
        {#if facts.guaranteed?.length}
          <div class="list">
            <Text variant="h4" as="h4">The plan checked</Text>
            <ul>
              {#each facts.guaranteed as line (line)}<li>{line}</li>{/each}
            </ul>
          </div>
        {/if}
        {#if facts.unknown?.length}
          <div class="list">
            <Text variant="h4" as="h4">The plan cannot know</Text>
            <ul>
              {#each facts.unknown as line (line)}<li>{line}</li>{/each}
            </ul>
          </div>
        {/if}
      </div>
    {/if}

    <div class="list">
      <Text variant="h4" as="h4">If you apply it</Text>
      <ul>
        {#each copy.effects as line (line)}<li>{line}</li>{/each}
      </ul>
    </div>

    <div class="list">
      <Text variant="h4" as="h4">Before you apply</Text>
      <ul>
        {#each facts.limitations ?? [] as line (line)}<li>{line}</li>{/each}
        <li>
          {#if copy.nativeRecheck}
            Temporal checks the version you reviewed and refuses the delete if
            it changed since.
          {:else}
            The digest, your access and the current state are checked again when
            you apply, but the state can still change before the dispatch.
          {/if}
        </li>
      </ul>
    </div>

    {#if direct !== undefined && (planning.stage === 'review' || planning.stage === 'applying' || planning.stage === 'failed')}
      <div class="policy" aria-live="polite">
        {#if direct.dispatch === 'review-plan-required'}
          <Callout variant="neutral" title="Plan-only on this host">
            <code class="identifier">{directLabel}</code> is refused when called directly
            and nothing is dispatched, so applying this reviewed plan is the only
            way to do it here.
          </Callout>
        {:else if directState === 'forbidden'}
          <Callout variant="warning" title="Direct call refused">
            The host requires a reviewed plan for <code class="identifier">
              {directLabel}
            </code>. Nothing was sent to Temporal (outcome: not-dispatched).
            <code class="error-code" data-error-code="FORBIDDEN">
              FORBIDDEN
            </code>
          </Callout>
        {:else if directState === 'sent'}
          <Callout variant="neutral" title="Sent without a review">
            The direct command was dispatched with no digest and no recheck. {copy
              .observed.detail} appears once Temporal reports it.
          </Callout>
        {:else if planning.stage === 'review'}
          <Text variant="caption" as="p">
            This host also runs <code class="identifier">{directLabel}</code> directly,
            without a review. Reviewing is the way to see what it acts on first.
          </Text>
        {/if}
      </div>
    {/if}

    {#if planning.stage === 'review'}
      <div class="actions">
        {#if showDirect}
          <InlineConfirmFlow
            quiet
            label="Run it directly"
            armedLabel="Press again to run it directly"
            armedHint="Skips this review"
            requestKey={`direct-${copy.operation}`}
            disabled={directState === 'sending'}
            onConfirm={() => void runDirect()}
          />
        {/if}
        <InlineConfirmFlow
          label={`Apply plan: ${copy.action}`}
          armedLabel="Press again to apply"
          armedHint="Sends the reviewed digest as the confirmation"
          requestKey={`apply-${copy.operation}`}
          destructive
          onConfirm={() => void planning.apply()}
        />
      </div>
    {:else if planning.stage === 'applying'}
      <Text variant="caption" as="p" role="status">
        Sending the reviewed plan to Temporal.
      </Text>
    {/if}

    {#if showChecks}
      <Steps
        variant="status"
        orientation="vertical"
        label="Apply progress"
        steps={(planning.stage === 'failed' ? checks.slice(0, 2) : checks).map(
          (step, index) => ({ ...step, done: index < checksDone }),
        )}
      />
    {/if}

    {#if planning.stage === 'unconfirmed' && error}
      <Callout
        variant="warning"
        title="The outcome of this request is not known"
      >
        The request was sent and the answer was lost, so this page cannot say
        whether it ran. Check what Temporal shows now before doing anything
        else.
        <code class="error-code" data-error-code={error.code}>
          {error.code}
        </code>
        {#snippet action()}{#if journalHref}<a href={journalHref}>
              See it in the command journal
            </a>{/if}{/snippet}
      </Callout>
    {/if}

    {#if planning.stage === 'failed' && error}
      <Callout variant="warning" title={error.message}>
        {#if error.outcome === 'not-dispatched'}Nothing was sent to Temporal
          (outcome: not-dispatched). {expired
            ? 'Prepare a new plan and review it again.'
            : 'Prepare a new plan to review the state as it is now.'}{:else}The
          host reported the outcome {error.outcome}.{/if}
        <code class="error-code" data-error-code={error.code}>
          {error.code}
        </code>
        {#snippet action()}{#if error.outcome === 'not-dispatched'}<Button
              variant="secondary"
              size="sm"
              label="Prepare a new plan"
              onclick={() => void planning.prepare()}
            />{/if}{/snippet}
      </Callout>
    {/if}

    {#if planning.stage === 'applied'}
      <Text variant="caption" as="p">
        This is what Temporal shows now. It does not prove that this request
        caused it.
      </Text>
      {#if afterApply}<div class="follow">{@render afterApply()}</div>{/if}
    {/if}
  {:else if error}
    <Callout variant="warning" title={error.message}>
      The plan could not be prepared, so nothing was changed.
      <code class="error-code" data-error-code={error.code}>{error.code}</code>
    </Callout>
  {/if}
</section>

<style>
  /* The review is the child of the row or section it belongs to: a panel in the same selected tone
     as that row, with no rule above it and no frame of its own, so it never reads as a card beside
     the table. */
  .review {
    display: grid;
    gap: var(--cinder-space-4);
    padding: var(--cinder-space-5);
    background: var(--cinder-selected-background);
    border-radius: var(--cinder-radius-md);
    margin-block-start: var(--cinder-space-4);
    max-inline-size: 100%;
  }
  .head {
    display: flex;
    gap: var(--cinder-space-3);
    align-items: center;
    justify-content: space-between;
  }
  /* The badge comes first and holds its own line, so a long title wraps beside it, not under it. */
  .title {
    display: flex;
    gap: var(--cinder-space-3);
    align-items: center;
    min-inline-size: 0;
  }
  h3 {
    margin: 0;
    font-size: var(--cinder-text-lg);
    font-weight: 600;
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  h3 code {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: 600;
  }
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
  .list {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .list ul {
    margin: 0;
    padding-inline-start: var(--cinder-space-5);
    display: grid;
    gap: var(--cinder-space-1);
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    gap: var(--cinder-space-5);
  }
  .policy {
    display: grid;
    gap: var(--cinder-space-3);
    justify-items: start;
  }
  /* One action row: the primary trails on desktop and comes first in the stack on a phone, so the
     quiet direct command never competes with it. The direct command comes first in the source so
     keyboard order follows the desktop reading order. */
  .actions {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    gap: var(--cinder-space-3) var(--cinder-space-5);
    align-items: center;
    justify-content: flex-end;
  }
  /* A button's 44px touch region reaches past its face, so stacked or wrapped buttons on a touch
     screen sit far enough apart that no two regions overlap. */
  @media (pointer: coarse) {
    .actions {
      row-gap: var(--cinder-space-5);
    }
  }
  @media (max-width: 40rem) {
    .actions {
      flex-direction: column-reverse;
      align-items: stretch;
    }
    .actions :global(.cinder-button),
    .actions :global(.cinder-inline-confirm__two-press > button) {
      inline-size: 100%;
    }
  }
  .follow {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-5);
    align-items: baseline;
  }
</style>

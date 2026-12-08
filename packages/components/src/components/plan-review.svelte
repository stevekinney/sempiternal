<script lang="ts" generics="Plan">
  // The review step every plannable action shares: prepare (plan.prepare), look (plan.show), then
  // apply with the digest as the confirmation (plan.apply). A reset has its own contracts and the
  // same shape. A held-back or refused step says why and never offers a retry that could send the
  // original command twice: an unknown outcome is reconciled in the command journal.
  //
  // The review is a Cinder Drawer, never a form inside the list that opened it: a non-modal panel
  // on the right at 900px and wider, and a modal sheet from the bottom below that. The list stays
  // whole beside it, and the review sits on the drawer's normal surface. Place it anywhere in a
  // page that is not inside a table (`check-ui-plan-review-placement` fails the build otherwise),
  // render it only while a review is open, and pair it with a `ReviewOpener`.
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    Button,
    Callout,
    CopyButton,
    Drawer,
    InlineLoading,
    Skeleton,
    Steps,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { getTemporalUiHost } from '../host/context.js';
  import { resolveLink } from '../host/links.js';
  import type { PlanFacts } from '../lib/plan-facts.js';
  import { holdReviewPanel } from '../lib/review-panel.svelte.js';
  import type { PlanDriver } from '../resources/plan-driver.js';
  import {
    createPlanResource,
    planErrors,
  } from '../resources/plan-resource.svelte.js';
  import InlineConfirmFlow from './inline-confirm-flow.svelte';

  type Copy = {
    /**
     * The title's words before the resource, such as `Delete schedule`. The resource follows in
     * monospace, so the title reads as a plain sentence: "Delete schedule `nightly-reconcile`".
     */
    title: string;
    /** The resource the plan acts on, such as `nightly-reconcile`. */
    resource: string;
    /** The apply control's label, such as `Delete schedule`. */
    action: string;
    /** The operation being planned, such as `schedule.delete`. */
    operation: string;
    /**
     * What happens if the plan is applied, one short sentence per line, such as "Removes the
     * endpoint." Say "This cannot be undone." here when it cannot. Identifiers in a sentence
     * (the resource, the operation, a dotted name) are set in monospace.
     */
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
    extra,
    autoPrepare = true,
    destructive = true,
    besideFrom = 900,
  }: {
    /** `plan.prepare`, `plan.show` and `plan.apply` for the action under review. */
    driver: PlanDriver<Plan>;
    /** What the review shows about the prepared plan, one line per fact. See `PlanFacts`. */
    describe: (plan: Plan) => PlanFacts;
    /** The review's words. See `Copy`. */
    copy: Copy;
    /** Offers the unreviewed path where the host allows it; pass `dispatch: 'review-plan-required'` on a plan-only host. */
    direct?: {
      dispatch: 'direct' | 'review-plan-required';
      run: () => Promise<unknown>;
    };
    /**
     * Called when the review closes, by its X, its Close button or Escape. The page clears what it
     * was reviewing. The argument is true when the plan had been applied by then.
     */
    onclose?: (applied: boolean) => void;
    /** Extra content once Temporal shows the effect, such as a link to the new run. */
    afterApply?: Snippet;
    /** Content under the review's lists whatever its stage, such as the write receipt of a batch. It receives the prepared plan, once there is one. */
    extra?: Snippet<[Plan | undefined]>;
    autoPrepare?: boolean;
    /** False for a plan that makes or starts something: Apply then takes the primary face, not the danger one. Red stays on deletes and removals. */
    destructive?: boolean;
    /** The width from which the review sits beside the page; below it the review is a sheet. */
    besideFrom?: number;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const planning = createPlanResource<Plan>({
    transport,
    driver: () => driver,
  });

  let open = $state(true);
  // A direct command skips the plan, so its outcome is held here: sent, refused before dispatch
  // (`failed`, which can be run again), or unconfirmed, when Temporal may have run it and nothing
  // may be sent again until the command journal has been checked.
  let directState = $state<
    'idle' | 'sending' | 'sent' | 'forbidden' | 'failed' | 'unconfirmed'
  >('idle');
  let directError = $state<
    { code: string; message: string; outcome?: string } | undefined
  >();

  // A panel beside the list at 900px and wider, a sheet from the bottom below that. The panel is a
  // little narrower below 1280px so the list keeps its room.
  // The width a review sits beside the page from is fixed for the life of the review.
  // svelte-ignore state_referenced_locally
  const sheet = new MediaQuery(`max-width: ${besideFrom - 1}px`, false);
  const medium = new MediaQuery('max-width: 1279px', false);

  $effect(() => {
    if (autoPrepare) void planning.prepare();
    return () => planning.dispose();
  });
  // A sheet covers the page and leaves no room to keep; a panel beside the list does.
  $effect(() => (sheet.current ? undefined : holdReviewPanel()));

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
      directState !== 'sent' &&
      directState !== 'unconfirmed',
  );
  // A command that was sent directly, or may have been, is not sent again through the plan.
  const showApply = $derived(
    directState !== 'sent' && directState !== 'unconfirmed',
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

  // Identifiers in a sentence are set in monospace: the resource, the operation, and any dotted
  // name. The resource and the operation match as whole words only, so a resource named `lab` is
  // not set inside "available".
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const identifierPattern = $derived(
    new RegExp(
      `(${[
        `(?<![\\w-])(?:${[copy.resource, copy.operation]
          .filter((name) => name !== '')
          .map(escape)
          .join('|')})(?![\\w-])`,
        '\\b[a-z]{2,}(?:\\.[a-z][a-z-]+)+\\b',
      ].join('|')})`,
      'g',
    ),
  );
  const parts = (text: string) =>
    text
      .split(identifierPattern)
      .map((part, index) => ({ part, code: index % 2 === 1 }));

  async function runDirect() {
    if (directState === 'sending') return;
    directState = 'sending';
    directError = undefined;
    try {
      await direct?.run();
      directState = 'sent';
    } catch (cause) {
      const detail = (
        cause as {
          detail?: { code?: string; message?: string; outcome?: string };
        }
      ).detail;
      directError = {
        code: detail?.code ?? 'UNKNOWN_OUTCOME',
        message:
          detail?.message ??
          (cause instanceof Error ? cause.message : 'The command failed.'),
        outcome: detail?.outcome,
      };
      directState =
        detail?.code === 'FORBIDDEN'
          ? 'forbidden'
          : detail?.outcome === 'not-dispatched'
            ? 'failed'
            : 'unconfirmed';
    }
  }
</script>

{#snippet prose(
  text: string,
)}{#each parts(text) as { part, code }, index (index)}{#if code}<code>
        {part}
      </code>{:else}{part}{/if}{/each}{/snippet}

<Drawer
  bind:open
  onExitComplete={() => onclose?.(planning.stage === 'applied')}
  title={`${copy.title} ${copy.resource}`.trim()}
  ariaLabelledby="review-title"
  placement={sheet.current ? 'bottom' : 'right'}
  modal={sheet.current}
  surface="default"
  size={medium.current ? 'sm' : 'md'}
  class="plan-review"
  data-plan-review=""
>
  {#snippet header()}
    <div class="head">
      <h2 id="review-title">
        {copy.title}{#if copy.resource !== ''}{' '}<code>
            {copy.resource}
          </code>{/if}
      </h2>
      <span class="close">
        <Button
          iconOnly
          variant="ghost"
          size="sm"
          label="Close review"
          onclick={() => (open = false)}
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
      </span>
    </div>
  {/snippet}

  <div class="review" data-plan-stage={planning.stage}>
    {#if planning.stage === 'preparing' || planning.stage === 'idle'}
      <InlineLoading
        status="active"
        description="Preparing the plan. Nothing changes yet"
      />
      <Skeleton lines={5} />
    {:else if facts !== undefined}
      <dl class="facts">
        {#each facts.items as fact (fact.term)}
          <div>
            <dt>{fact.term}</dt>
            <dd>
              {#if typeof fact.definition === 'string'}{fact.definition}{:else}<code>
                  {fact.definition.value}
                </code>{/if}
            </dd>
          </div>
        {/each}
        {#if facts.digest !== undefined}
          <div class="digest-row">
            <dt>
              Digest
              <CopyButton
                value={facts.digest}
                label="Copy the plan digest"
                copiedLabel="Digest copied"
              />
            </dt>
            <dd><code class="digest">{facts.digest}</code></dd>
          </div>
        {/if}
      </dl>

      {#if facts.liveQuery}
        <Callout variant="warning" title="A live query is not a list of runs">
          Temporal evaluates the query while the batch runs, so runs that begin
          to match later are included, and this review cannot name them.
        </Callout>
      {/if}

      {#if facts.guaranteed?.length}
        <div class="list">
          <h3>The plan checked</h3>
          <ul>
            {#each facts.guaranteed as line (line)}<li>
                {@render prose(line)}
              </li>{/each}
          </ul>
        </div>
      {/if}
      {#if facts.unknown?.length}
        <div class="list">
          <h3>The plan cannot know</h3>
          <ul>
            {#each facts.unknown as line (line)}<li>
                {@render prose(line)}
              </li>{/each}
          </ul>
        </div>
      {/if}

      <div class="list">
        <h3>If you apply it</h3>
        <ul>
          {#each copy.effects as line (line)}<li>
              {@render prose(line)}
            </li>{/each}
        </ul>
      </div>

      {#if facts.limitations?.length}
        <div class="list">
          <h3>What this plan does not cover</h3>
          <ul>
            {#each facts.limitations as line (line)}<li>
                {@render prose(line)}
              </li>{/each}
          </ul>
        </div>
      {/if}

      {#if direct !== undefined && (planning.stage === 'review' || planning.stage === 'applying' || planning.stage === 'failed')}
        <div class="policy" aria-live="polite">
          {#if direct.dispatch === 'review-plan-required'}
            <Callout variant="neutral" title="Plan-only on this host">
              <code class="identifier">{directLabel}</code> is refused when called
              directly, so this plan is the only way to apply it.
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
          {:else if directState === 'failed' && directError}
            <Callout variant="warning" title={directError.message}>
              Nothing was sent to Temporal (outcome: not-dispatched).
              <code class="error-code" data-error-code={directError.code}>
                {directError.code}
              </code>
            </Callout>
          {:else if directState === 'unconfirmed' && directError}
            <Callout
              variant="warning"
              title="The outcome of this request is not known"
            >
              The direct command was sent and the answer was lost, so this page
              cannot say whether it ran. Check what Temporal shows now before
              doing anything else.
              <code class="error-code" data-error-code={directError.code}>
                {directError.code}
              </code>
              {#snippet action()}{#if journalHref}<a href={journalHref}>
                    See it in the command journal
                  </a>{/if}{/snippet}
            </Callout>
          {/if}
        </div>
      {/if}

      {#if planning.stage === 'applying'}
        <Text variant="caption" as="p" role="status">
          Sending the reviewed plan to Temporal.
        </Text>
      {/if}

      {#if showChecks}
        <Steps
          variant="status"
          orientation="vertical"
          label="Apply progress"
          steps={(planning.stage === 'failed'
            ? checks.slice(0, 2)
            : checks
          ).map((step, index) => ({ ...step, done: index < checksDone }))}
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
      {#if extra}{@render extra(planning.plan)}{/if}
    {:else if error}
      <Callout variant="warning" title={error.message}>
        The plan could not be prepared, so nothing was changed.
        <code class="error-code" data-error-code={error.code}>
          {error.code}
        </code>
      </Callout>
    {/if}
  </div>

  {#snippet footer()}
    {#if planning.stage === 'review' && showApply}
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
        <div class="primary">
          <InlineConfirmFlow
            label={`Apply plan: ${copy.action}`}
            armedLabel="Press again to apply"
            armedHint="Sends the reviewed digest as the confirmation"
            requestKey={`apply-${copy.operation}`}
            {destructive}
            disabled={directState === 'sending'}
            onConfirm={() => {
              // A direct command in flight may still turn out unconfirmed, so nothing else is sent.
              if (directState === 'sending') return;
              void planning.apply();
            }}
          />
        </div>
      </div>
    {:else}
      <Button
        variant="secondary"
        label="Close"
        onclick={() => (open = false)}
      />
    {/if}
  {/snippet}
</Drawer>

<style>
  /* The review is a drawer on the normal surface: the list beside it is whole, and only its row is
     marked. The panel below 1280px is a little wider than Cinder's small one so the two footer
     buttons share a line. */
  :global(
    .plan-review
      .cinder-drawer__panel[data-cinder-placement='right'][data-cinder-size='sm']
  ) {
    width: min(24rem, 100vw);
  }
  /* The title takes the room and wraps inside it; the close X keeps its size at the header's right
     edge, on the title's first line. */
  .head {
    display: flex;
    gap: var(--cinder-space-3);
    align-items: flex-start;
    justify-content: space-between;
    min-inline-size: 0;
    inline-size: 100%;
  }
  .head h2 {
    flex: 1 1 0;
  }
  .close {
    flex: none;
  }
  /* The header's top padding matches its side padding, on a sheet as well as a panel. */
  :global(.plan-review .cinder-drawer__panel .cinder-drawer__header) {
    padding: var(--cinder-space-5);
    padding-block-end: var(--cinder-space-3);
  }
  /* The close X sits at the title's end, so the drawer's own corner control steps aside. */
  :global(.plan-review .cinder-drawer__close) {
    display: none;
  }
  :global(.plan-review .cinder-drawer__header) {
    justify-content: flex-start;
  }
  /* The body takes the height of its content, so the footer sits right under it; a long body still
     scrolls above a pinned footer. */
  :global(.plan-review .cinder-drawer__body) {
    flex: 0 1 auto;
  }
  h2 {
    margin: 0;
    font-size: var(--cinder-text-lg);
    font-weight: 600;
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  h2 code {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: 600;
  }
  .review {
    display: grid;
    gap: var(--cinder-space-5);
  }
  /* One line per field, the label muted and the value after it. */
  .facts {
    margin: 0;
    display: grid;
    gap: var(--cinder-space-2);
  }
  .facts > div {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    gap: var(--cinder-space-3);
    align-items: baseline;
  }
  dt {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  /* The digest is the one long value: its label sits above it, and it is two lines of 32
     characters. */
  .facts > .digest-row {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-1);
  }
  /* 64 characters in a block exactly 32 characters wide: two even lines, one text value. */
  .digest {
    display: block;
    inline-size: 32ch;
    max-inline-size: 100%;
    word-break: break-all;
    font-size: var(--cinder-text-xs);
    letter-spacing: 0;
  }
  dd {
    margin: 0;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .facts code,
  .list code,
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: 0.92em;
  }
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }
  .error-code {
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
  .list {
    display: grid;
    gap: var(--cinder-space-2);
  }
  h3 {
    margin: 0;
    font-size: var(--cinder-text-base);
    font-weight: 600;
  }
  /* Regular weight at every width, and a line of no more than about 75 characters. */
  .list ul {
    margin: 0;
    padding-inline-start: var(--cinder-space-5);
    display: grid;
    gap: var(--cinder-space-2);
    max-inline-size: 75ch;
    font-weight: 400;
  }
  .list li {
    font-weight: 400;
  }
  .policy:empty {
    display: none;
  }
  .policy {
    display: grid;
    gap: var(--cinder-space-3);
    justify-items: start;
  }
  .follow {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-5);
    align-items: baseline;
  }
  /* One action row on one line: the direct command first, the solid danger apply at the trailing
     edge. Each action sits in an element that holds its size (the direct one's own wrapper is in
     inline-confirm-flow.svelte), so the row never shrinks a button. */
  .primary {
    flex: none;
  }
  .actions {
    display: flex;
    flex-wrap: nowrap;
    gap: var(--cinder-space-3);
    align-items: center;
    justify-content: flex-end;
    inline-size: 100%;
  }
  /* A button's 44px touch region reaches past its face, so stacked buttons on a touch screen sit far
     enough apart that no two regions overlap. */
  @media (pointer: coarse) {
    .actions {
      row-gap: var(--cinder-space-5);
    }
  }
  @media (max-width: 22rem) {
    .actions {
      /* Stack in reading order so Tab follows the same path as the eye. */
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>

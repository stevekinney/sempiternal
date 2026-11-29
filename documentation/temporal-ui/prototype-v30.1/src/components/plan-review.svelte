<script lang="ts" module>
  // Which planned commands this host will run directly. A plan-only host runs them only from a
  // reviewed plan, so every review panel on every page reads the same policy.
  export const hostPolicy = $state({ planOnly: false, seeded: false });
  // Whether a review is open, so the page can leave room for it beside the list (app.svelte).
  export const reviewPanel = $state({ open: false });
  // The prototype's own example controls live on the page, outside the review, in the design notes.
  export const reviewExample = $state({ outcome: 'applies', extra: [] as { value: string; label: string }[], mounted: false });
</script>

<script lang="ts">
  // The review step every plannable action shares: prepare (plan.prepare), look (plan.show), then
  // apply with the digest as the confirmation (plan.apply). Reset has its own contracts but the same shape.
  import type { Snippet } from 'svelte';
  import { Button, Callout, Collapsible, CopyButton, Drawer, InlineConfirm, InlineLoading, Skeleton, Steps, Text } from '@lostgradient/cinder';
  import { planErrors, resetErrors, type PlanSample } from '../sample-plans';
  import { deepLink } from '../state.svelte';

  let {
    prepare,
    onclose,
    afterApply,
    outcomes = [],
    besideFrom = 1500,
    destructive = true,
    zone = '',
    extra,
    revealRow = false,
  }: {
    /** Prepares the plan. A second call, with a higher generation, is a fresh plan with a new digest. */
    prepare: (generation: number) => PlanSample;
    /** Called when the review closes; `applied` says whether the plan had been applied, so the page can draw the state it left. */
    onclose?: (applied: boolean) => void;
    /** The width from which the review sits beside the list instead of over the page. Milestone 4 pages pass 1100. */
    besideFrom?: number;
    /** Whether applying is destructive. A plan that creates something takes the primary face instead of the danger one. */
    destructive?: boolean;
    /** The zone the plan's clock times are in, said once on the Prepared line. */
    zone?: string;
    /** Content a page adds under the facts, such as the write receipt. */
    extra?: Snippet;
    /** Scrolls the row under review into view when the review opens, so the table never sits below the fold behind it. */
    revealRow?: boolean;
    /** Extra content once Temporal shows the effect, such as a link to the new run. */
    afterApply?: Snippet;
    /** Extra example outcomes this action can have, beyond the three every plan has. */
    outcomes?: { value: string; label: string; message: string }[];
  } = $props();

  if (!hostPolicy.seeded) {
    hostPolicy.seeded = true;
    if (deepLink.parameters.policy === 'plan-only') hostPolicy.planOnly = true;
  }

  // A review is a drawer: a panel beside the list on a wide screen, a modal panel over the page on a
  // laptop or tablet, a sheet from the bottom on a phone. Only the wide panel asks the page to make
  // room, so opening a review never reflows the page behind it at a narrower width.
  let open = $state(true);
  let phone = $state(false);
  let medium = $state(false);
  // Below 1500px there is no room beside the list, so the review is a modal panel over the page.
  let overlay = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 899px)');
    const wide = matchMedia('(max-width: 1279px)');
    const roomy = matchMedia(`(max-width: ${besideFrom - 1}px)`);
    const sync = () => {
      phone = media.matches;
      medium = wide.matches;
      overlay = roomy.matches;
    };
    sync();
    media.addEventListener('change', sync);
    wide.addEventListener('change', sync);
    roomy.addEventListener('change', sync);
    return () => {
      media.removeEventListener('change', sync);
      wide.removeEventListener('change', sync);
      roomy.removeEventListener('change', sync);
    };
  });
  $effect(() => {
    if (!open) onclose?.(stage === 'applied');
  });
  $effect(() => {
    if (!revealRow || overlay || phone) return;
    requestAnimationFrame(() => document.querySelector('tr[data-reviewing], [data-reviewing-row]')?.scrollIntoView({ block: 'start', behavior: 'instant' }));
  });
  $effect(() => {
    reviewPanel.open = !phone && !overlay;
    return () => (reviewPanel.open = false);
  });
  reviewExample.outcome = deepLink.parameters.outcome ?? 'applies';
  $effect(() => {
    reviewExample.mounted = true;
    reviewExample.extra = outcomes.map(({ value, label }) => ({ value, label }));
    return () => {
      reviewExample.mounted = false;
      reviewExample.extra = [];
    };
  });

  let generation = $state(0);
  const plan = $derived(prepare(generation));
  const reset = $derived(plan.operation === 'workflow.reset');

  type Stage = 'preparing' | 'review' | 'applying' | 'applied' | 'failed';
  let stage = $state<Stage>('preparing');
  let progress = $state(0);
  let failure = $state<{ message: string; code: string; expired: boolean } | null>(null);
  let direct = $state<'idle' | 'forbidden' | 'sent'>('idle');
  let directArmed = $state(false);
  function pressDirect() {
    if (!directArmed) {
      directArmed = true;
      later(() => (directArmed = false), 3000);
      return;
    }
    directArmed = false;
    direct = 'sent';
  }
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (callback: () => void, delay: number) => timers.push(setTimeout(callback, delay));
  $effect(() => () => timers.forEach(clearTimeout));

  // Reading the current state takes a moment, and is a read: nothing has changed yet.
  function start() {
    stage = 'preparing';
    later(() => (stage = 'review'), 350);
  }
  start();

  const checks = $derived([
    { id: 'digest', label: 'Digest matches the reviewed plan', description: 'The confirmation you send is the digest above' },
    { id: 'authorize', label: 'Authorization checked again', description: 'The host decides again whether you may do this' },
    { id: 'recheck', label: 'Current state compared with the plan', description: plan.nativeRecheck ? 'The reviewed version goes to Temporal with the command' : 'Read just before dispatch' },
    { id: 'dispatch', label: 'Sent to Temporal' },
    { id: 'observed', label: plan.observed.label, description: plan.observed.detail },
  ]);

  function apply() {
    stage = 'applying';
    progress = 1;
    failure = null;
    const custom = outcomes.find((item) => item.value === reviewExample.outcome);
    const outcome = reviewExample.outcome;
    const failAt = outcome === 'changed' ? 3 : outcome === 'expired' ? 3 : custom ? 3 : 0;
    const settle = (steps: number) => {
      progress = steps;
      if (steps >= 5) stage = 'applied';
    };
    if (failAt) {
      later(() => (progress = 2), 300);
      later(() => (progress = 3), 650);
      later(() => {
        stage = 'failed';
        const expired = outcome === 'expired';
        failure = custom
          ? { message: custom.message, code: '', expired: false }
          : { message: expired ? (reset ? resetErrors.expired : planErrors.expired) : reset ? resetErrors.changed : planErrors.changed, code: 'CONFLICT', expired };
      }, 1000);
      return;
    }
    later(() => settle(2), 300);
    later(() => settle(3), 650);
    later(() => settle(4), 1000);
    later(() => settle(5), 1300);
  }

  function again() {
    generation += 1;
    failure = null;
    progress = 0;
    reviewExample.outcome = 'applies';
    start();
  }

  // Only what the title does not already say: a single exact target is the title, so it is not repeated.
  const selectionItems = $derived.by((): { term: string; lead?: string; definition: string; code?: boolean }[] => {
    const { selection } = plan;
    if (selection.type === 'exact') return selection.count === 1 ? [] : [{ term: 'Acts on', definition: `${selection.count} exact targets` }];
    if (selection.type === 'frozen-query')
      return [
        { term: 'Acts on', definition: `${selection.count.toLocaleString('en-US')} runs, frozen at prepare` },
        { term: 'Query', definition: selection.query, code: true },
      ];
    return [
      { term: 'Acts on', definition: 'Whatever the query matches while the batch runs. No count is known now.' },
      { term: 'Query', definition: selection.query, code: true },
    ];
  });
  // A resource is `noun identifier`: only the identifier is monospace, and a resource the title names is not repeated.
  const evidence = $derived(
    plan.preconditions.flatMap((item) => {
      if (item.label !== 'Resource') return [{ term: item.label, definition: item.value, code: item.code } as { term: string; lead?: string; definition: string; code?: boolean }];
      const space = item.value.lastIndexOf(' ');
      const lead = space < 0 ? '' : item.value.slice(0, space + 1);
      const identifier = item.value.slice(space + 1);
      return plan.title.includes(identifier) ? [] : [{ term: 'Resource', lead, definition: identifier, code: true }];
    }),
  );
  // With a zone named, clock times read in 24 hours like the rest of the page (`9:42 PM` becomes `21:42`).
  const clockText = (text: string) => (zone ? text.replace(/^(\d+):(\d+) (AM|PM)$/, (_, hour: string, minute: string, half: string) => `${String((Number(hour) % 12) + (half === 'PM' ? 12 : 0)).padStart(2, '0')}:${minute}`) : text);
  const facts = $derived([...selectionItems, ...evidence, { term: 'Prepared', definition: `${clockText(plan.preparedAt)}, expires ${clockText(plan.expiresAt)}${zone ? ` ${zone}` : ''}` }]);
  // Identifiers in a sentence are set in monospace: the planned command, the resource, and any dotted name.
  const identifierPattern = $derived.by(() => {
    const names = [plan.target, plan.operation].filter(Boolean).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    // Backticks mark an identifier the plan's author named; event numbers and run tails are always identifiers.
    return new RegExp(`(\`[^\`]+\`|${[...names, '#\\d+', '…[0-9a-f]{6}', '\\b[a-z]{2,}(?:\\.[a-z][a-z-]+)+\\b'].join('|')})`, 'g');
  });
  const parts = (text: string) => text.split(identifierPattern).map((part, index) => ({ part: index % 2 === 1 ? part.replace(/^`|`$/g, '') : part, code: index % 2 === 1 }));
  // The resource the plan acts on is set in monospace inside a plain sentence: Delete namespace `default`.
  const titleParts = $derived(plan.target && plan.title.endsWith(plan.target) ? { lead: plan.title.slice(0, -plan.target.length), target: plan.target } : { lead: plan.title, target: '' });
  // A title may mark identifiers with backticks: Reset `workflow-id` to event #3.
  const titleSegments = $derived(plan.title.includes('`') ? plan.title.split('`').map((part, index) => ({ part, code: index % 2 === 1 })) : null);
  const directLabel = $derived(plan.operation === 'workflow.reset' ? 'reset' : plan.operation);
</script>

<Drawer bind:open title={plan.title.replaceAll('`', '')} ariaLabelledby="review-title" placement={phone ? 'bottom' : 'right'} modal={phone || overlay} size={medium ? 'sm' : 'md'} class="plan-review">
  {#snippet header()}
    <div class="head">
      <h2 id="review-title">{#if titleSegments}{#each titleSegments as { part, code }, index (index)}{#if code}<code>{part}</code>{:else}{part}{/if}{/each}{:else}{titleParts.lead}{#if titleParts.target}<code>{titleParts.target}</code>{/if}{/if}</h2>
      <Button iconOnly variant="ghost" size="sm" label="Close review" onclick={() => (open = false)}>
        {#snippet leadingIcon()}<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>{/snippet}
      </Button>
    </div>
  {/snippet}

  <div class="review">
    {#if stage === 'preparing'}
      <InlineLoading status="active" description="Preparing the plan. Nothing changes yet" />
      <Skeleton lines={5} />
    {:else if stage === 'review'}
      {@render details()}
      {@render policyBlock()}
    {:else}
      <!-- Once the plan is applying or has an outcome, the outcome leads and the reviewed plan folds below it, so nothing the person needs is under the fold. -->
      <Steps steps={checks.slice(0, stage === 'failed' ? 2 : checks.length).map((step, index) => ({ ...step, done: index < progress }))} variant="status" orientation="vertical" label="Apply progress" />

      {#if stage === 'failed' && failure}
        <Callout variant="warning" title={failure.message}>
          Nothing was sent to Temporal (outcome: not-dispatched). {failure.expired ? 'Prepare a new plan and review it again.' : 'Prepare a new plan to review the state as it is now.'}{#if failure.code}{' '}<code class="error-code">{failure.code}</code>{/if}
          {#snippet action()}<Button variant="secondary" size="sm" label="Prepare a new plan" onclick={again} />{/snippet}
        </Callout>
      {/if}

      {#if stage === 'applied'}
        <Text variant="caption" as="p">This is what Temporal shows now. It does not prove that this request caused it.</Text>
        {#if afterApply}<div class="follow">{@render afterApply()}</div>{/if}
      {/if}

      {@render policyBlock()}
      <Collapsible trigger={stage === 'applied' ? 'What was applied' : 'The plan you reviewed'}>
        <div class="review">{@render details()}</div>
      </Collapsible>
    {/if}
  </div>

  {#snippet footer()}
    {#if stage === 'review'}
      <div class="actions">
        {#if !hostPolicy.planOnly && direct !== 'sent'}
          <Button variant="secondary" size="sm" label={directArmed ? 'Press again to run it directly' : 'Run it directly'} onclick={pressDirect} onblur={() => (directArmed = false)} />
        {/if}
        <div class="primary"><InlineConfirm presentation="two-press" confirmLabel={`Apply plan: ${plan.action}`} armedLabel="Press again to apply" armedHint="Sends the reviewed digest as the confirmation" requestKey={`apply-${plan.operation}`} {destructive} onConfirm={apply} /></div>
      </div>
    {:else}
      <Button variant="secondary" label="Close" onclick={() => (open = false)} />
    {/if}
  {/snippet}
</Drawer>

{#snippet details()}
  <dl class="facts">
    {#each facts as fact (fact.term)}
      <div><dt>{fact.term}</dt><dd>{#if fact.lead}{fact.lead}{/if}{#if fact.code}<code>{fact.definition}</code>{:else}{fact.definition}{/if}</dd></div>
    {/each}
    <div>
      <dt>Digest <CopyButton value={plan.digest} label="Copy the plan digest" copiedLabel="Digest copied" /></dt>
      <dd><code class="digest">{plan.digest}</code></dd>
    </div>
  </dl>

  {#if extra}{@render extra()}{/if}

  {#if plan.selection.type === 'live-query'}
    <Callout variant="warning" title="A live query is not a list of runs">
      Temporal evaluates the query while the batch runs, so runs that begin to match later are included, and this review cannot name them.
    </Callout>
  {/if}

  {#if reset && (plan.guaranteed?.length || plan.unknown?.length)}
    {#if plan.guaranteed?.length}
      <div class="list">
        <h3>The plan checked</h3>
        <ul>{#each plan.guaranteed as line (line)}<li>{@render prose(line)}</li>{/each}</ul>
      </div>
    {/if}
    {#if plan.unknown?.length}
      <div class="list">
        <h3>The plan cannot know</h3>
        <ul>{#each plan.unknown as line (line)}<li>{@render prose(line)}</li>{/each}</ul>
      </div>
    {/if}
  {/if}

  <div class="list">
    <h3>If you apply it</h3>
    <ul>{#each plan.effects as line (line)}<li>{@render prose(line)}</li>{/each}</ul>
  </div>

  {#if plan.limitations.length}
    <div class="list">
      <h3>What this plan does not cover</h3>
      <ul>{#each plan.limitations as line (line)}<li>{@render prose(line)}</li>{/each}</ul>
    </div>
  {/if}
{/snippet}

{#snippet policyBlock()}
  {#if stage === 'review' || stage === 'failed' || stage === 'applying'}
    <div class="policy" aria-live="polite">
      {#if hostPolicy.planOnly}
        <Callout variant="neutral" title={`${directLabel} is plan-only on this host`}>
          A direct call is refused and nothing is dispatched, so applying this reviewed plan is the only way to do it here.
        </Callout>
        {#if direct === 'forbidden'}
          <Callout variant="warning" title="Direct call refused">The host requires a reviewed plan for <code>{directLabel}</code>. Nothing was sent to Temporal (outcome: not-dispatched). <code class="error-code">FORBIDDEN</code></Callout>
        {:else if stage === 'review'}
          <div><Button variant="secondary" size="sm" label="Try the direct command" onclick={() => (direct = 'forbidden')} /></div>
        {/if}
      {:else if stage === 'review'}
        {#if direct === 'sent'}
          <Callout variant="neutral" title="Sent without a review">No digest and no recheck. {plan.observed.detail} appears once Temporal reports it.</Callout>
        {/if}
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet prose(text: string)}{#each parts(text) as { part, code }, index (index)}{#if code}<code>{part}</code>{:else}{part}{/if}{/each}{/snippet}

<style>
  /* The review is a drawer on the normal surface: the list beside it is whole, and only its row is marked. */
  /* The medium drawer is a little wider than Cinder's small one so the two footer buttons share a line. */
  :global(.plan-review .cinder-drawer__panel[data-cinder-placement='right'][data-cinder-size='sm']) { width: min(24rem, 100vw); }
  /* A bottom sheet spans the viewport at every width below 900px, whatever its size token. */
  :global(.plan-review .cinder-drawer__panel[data-cinder-placement='bottom']) { width: 100%; max-width: 100vw; }
  /* The title takes the room and wraps inside it; the close X keeps its size at the header's right edge, on the title's first line. */
  .head { display: flex; gap: var(--cinder-space-3); align-items: flex-start; justify-content: space-between; min-inline-size: 0; inline-size: 100%; }
  .head h2 { flex: 1 1 0; }
  .head :global(.cinder-button) { flex: none; }
  /* The header's top padding matches its side padding, on a sheet as well as a panel. */
  :global(.plan-review .cinder-drawer__panel .cinder-drawer__header) { padding: var(--cinder-space-5); padding-block-end: var(--cinder-space-3); }
  /* The close X sits right after the title, so the drawer's own corner control steps aside. */
  :global(.plan-review .cinder-drawer__close) { display: none; }
  /* The body takes focus when a sheet opens so a screen reader starts in it; it is not a control, so it draws no ring. */
  :global(.plan-review .cinder-drawer__body:focus), :global(.plan-review .cinder-drawer__body:focus-visible) { outline: none; box-shadow: none; }
  :global(.plan-review .cinder-drawer__header) { justify-content: flex-start; }
  /* The body takes the height of its content, so the footer sits right under it; a long body still scrolls above a pinned footer. */
  :global(.plan-review .cinder-drawer__body) { flex: 0 1 auto; }
  h2 { margin: 0; font-size: var(--cinder-text-lg); font-weight: 600; overflow-wrap: anywhere; min-inline-size: 0; }
  h2 code { font-family: var(--cinder-font-mono); font-size: 0.95em; font-weight: 600; }
  .review { display: grid; gap: var(--cinder-space-5); }
  /* One line per field, the label muted and the value after it. */
  .facts { margin: 0; display: grid; gap: var(--cinder-space-2); }
  .facts > div { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: var(--cinder-space-3); align-items: baseline; }
  dt { color: var(--cinder-text-muted); font-size: var(--cinder-text-sm); }
  /* 64 characters: one line where the sheet has room for them, and wrapped at the sheet's own edge where it has not. */
  .digest { display: block; inline-size: min(64ch, 100%); word-break: break-all; font-size: var(--cinder-text-xs); letter-spacing: 0; }
  dd { margin: 0; min-inline-size: 0; overflow-wrap: anywhere; }
  /* On a phone the label column gives up some width, so the digest's 64 characters wrap as two even lines of 32 inside the sheet. */
  @media (max-width: 480px) {
    .facts > div { grid-template-columns: 5rem minmax(0, 1fr); }
    .digest { inline-size: min(32ch, 100%); }
  }
  .facts code, .list code, h2 code { font-family: var(--cinder-font-mono); font-size: 0.92em; }
  .list { display: grid; gap: var(--cinder-space-2); }
  h3 { margin: 0; font-size: var(--cinder-text-base); font-weight: 600; }
  /* Regular weight at every width, and a line of no more than about 75 characters. */
  .list ul { margin: 0; padding-inline-start: var(--cinder-space-5); display: grid; gap: var(--cinder-space-2); max-inline-size: 75ch; font-weight: 400; }
  .list li { font-weight: 400; }
  .policy:empty { display: none; }
  .policy, .examples { display: grid; gap: var(--cinder-space-3); justify-items: start; }
  .follow { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-5); align-items: baseline; }
  .primary, .actions :global(.cinder-button) { flex: none; }
  .actions :global(.cinder-button__label) { white-space: nowrap; }
  .actions { display: flex; flex-wrap: nowrap; gap: var(--cinder-space-3); align-items: center; justify-content: flex-end; inline-size: 100%; }
  /* If the footer ever has to stack, the primary goes on top. */
  @media (max-width: 22rem) { .actions { flex-direction: column-reverse; align-items: stretch; } }
</style>

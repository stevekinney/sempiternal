<script lang="ts">
  // `worker-fleet.prepare` then `worker-fleet.apply`: set a desired replica count, review the
  // signed plan in a drawer beside the page, and apply it with its digest. It changes a fleet the
  // host owns, outside Temporal, and says so once, on the apply control. A fleet has no direct
  // command. There is no read of the fleet's current count: it arrives in the prepared plan, so
  // nothing here says what the fleet has until a plan is prepared.
  import {
    Button,
    Callout,
    Collapsible,
    CopyButton,
    Drawer,
    NumberInput,
    Text,
  } from '@lostgradient/cinder';
  import { MediaQuery } from 'svelte/reactivity';
  import { getTemporalTransport } from 'temporal-svelte';
  import { TemporalOperationError } from 'sempiternal-web';
  import type { OperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import InlineConfirmFlow from '../../../components/inline-confirm-flow.svelte';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import {
    capabilityCopy,
    type CapabilityKind,
  } from '../../../lib/capability.js';
  import { holdReviewPanel } from '../../../lib/review-panel.svelte.js';
  import { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import {
    changeOf,
    changeWords,
    classifyApply,
    classifyPrepare,
    plural,
    preparedWords,
    replicaProblem,
    short,
    titleOf,
    type ApplyFailure,
    type PrepareRefusal,
  } from '../lib/fleet.js';
  import type { QueueTaskType } from '../lib/queue-facts.js';
  import { applyFleet, prepareFleet, type FleetPlan } from '../operations.js';

  let {
    taskQueue,
    taskType,
    kind,
  }: {
    taskQueue: string;
    taskType: QueueTaskType;
    /** What `connection.capabilities` said about `worker-fleet.prepare`, once the host answered. */
    kind: CapabilityKind | undefined;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const reference = $derived({
    kind: 'task-queue' as const,
    connectionId: host().scope.connectionId,
    namespace: host().scope.namespace ?? '',
    taskQueue,
    taskType,
  });

  const installed = $derived(
    kind !== 'not-installed' && kind !== 'host-configuration',
  );
  const held = $derived(
    kind !== undefined && capabilityCopy[kind].blocks && installed,
  );

  let desired = $state<number | null>(null);
  const error = $derived(replicaProblem(desired));
  type Stage =
    | 'edit'
    | 'preparing'
    | 'review'
    | 'applying'
    | 'applied'
    | 'failed'
    | 'refused';
  let stage = $state<Stage>('edit');
  let plan = $state.raw<FleetPlan | undefined>();
  let refusal = $state.raw<
    { kind: PrepareRefusal; error: OperationError } | undefined
  >();
  let failure = $state.raw<ApplyFailure | undefined>();
  let generation = $state(0);
  let open = $state(false);
  let controller: AbortController | undefined;

  // The review sits beside the page from 1100px and is a modal sheet below that.
  const sheet = new MediaQuery('max-width: 1099px', false);
  const medium = new MediaQuery('max-width: 1279px', false);
  $effect(() => {
    if (!open || sheet.current) return;
    return holdReviewPanel();
  });
  $effect(() => () => controller?.abort());

  const commands = createCommandOperation({ transport, scope });
  $effect(() => () => commands.dispose());

  function reset() {
    controller?.abort();
    stage = 'edit';
    plan = undefined;
    failure = undefined;
    open = false;
  }
  // Closing a review that has not been applied drops its plan; a plan being applied stays open.
  $effect(() => {
    if (open || stage === 'edit' || stage === 'preparing') return;
    if (stage === 'applying') {
      open = true;
      return;
    }
    if (stage === 'refused') return;
    reset();
  });

  async function prepare() {
    if (error !== undefined || desired === null) return;
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    stage = 'preparing';
    refusal = undefined;
    failure = undefined;
    try {
      const prepared = await transport().execute(
        prepareFleet,
        { desired: { queue: reference, replicas: desired } },
        { signal: mine.signal },
      );
      if (mine.signal.aborted) return;
      plan = prepared;
      generation += 1;
      stage = 'review';
      open = true;
    } catch (cause) {
      if (mine.signal.aborted) return;
      if (!(cause instanceof TemporalOperationError)) throw cause;
      if (cause.detail.code === 'CANCELED') return;
      refusal = { kind: classifyPrepare(cause.detail), error: cause.detail };
      stage = 'refused';
    }
  }

  async function apply() {
    if (plan === undefined) return;
    const sent = plan;
    stage = 'applying';
    failure = undefined;
    try {
      const input = { plan: sent, confirm: sent.digest };
      await commands.run(
        applyFleet,
        input,
        applyFleet.reference(input, transport().context),
        undefined,
        'Scale worker fleet',
      );
      stage = 'applied';
    } catch (cause) {
      if (!(cause instanceof TemporalOperationError)) throw cause;
      failure = classifyApply(cause.detail);
      stage = 'failed';
    }
  }

  function again() {
    const keep = desired;
    reset();
    desired = keep;
    void prepare();
  }

  const change = $derived(plan === undefined ? 0 : changeOf(plan));
  const drawerTitle = $derived(
    plan === undefined ? 'Scale the fleet' : titleOf(plan),
  );
  const reviewing = $derived(
    open &&
      (stage === 'review' ||
        stage === 'applying' ||
        stage === 'applied' ||
        stage === 'failed'),
  );
</script>

<div
  data-fleet-scaling={installed
    ? held
      ? 'held'
      : 'installed'
    : 'not-installed'}
>
  {#if !installed}
    <Callout
      variant="neutral"
      title="Worker fleet scaling is not installed here"
    >
      Scaling is available only when the host connects a fleet it controls. A
      host enables <code>worker-fleet prepare</code> and
      <code>worker-fleet apply</code> by passing a
      <code>WorkerFleetAdapter</code> as <code>workerFleet</code> to
      <code>createTemporalOperator</code>. Until then this server cannot read or
      change any Worker fleet.
    </Callout>
  {:else}
    <div class="fleet">
      {#if held && kind !== undefined}
        <CapabilityReason {kind} operation="worker-fleet.prepare" />
      {/if}
      <div class="field">
        <NumberInput
          id="fleet-replicas"
          label="Desired replicas"
          description="A whole number from 0 to 10,000."
          value={desired}
          onValueChange={(next) => (desired = next)}
          {error}
          disabled={held}
        />
      </div>
      <div class="prepare">
        <ReviewOpener
          label="Prepare a plan"
          activeLabel="Plan under review"
          size="md"
          active={reviewing}
          disabled={held ||
            stage === 'preparing' ||
            desired === null ||
            error !== undefined}
          onclick={() => void prepare()}
        />
        {#if desired === null && stage !== 'preparing' && !reviewing}
          <Text variant="caption" as="span">
            Enter a count to prepare a plan.
          </Text>
        {/if}
      </div>
      {#if stage === 'preparing'}
        <Text variant="caption" as="p" role="status">
          Reading the fleet. Nothing changes yet.
        </Text>
      {:else if stage === 'refused' && refusal !== undefined}
        <div class="notice" data-fleet-refusal={refusal.kind}>
          {#if refusal.kind === 'forbidden'}
            <Callout
              variant="warning"
              title="You may not prepare a plan for this queue"
            >
              The host did not read the fleet, and nothing was prepared or sent.{' '}<code
                class="error-code"
              >
                {refusal.error.code}
              </code>
            </Callout>
          {:else if refusal.kind === 'unavailable'}
            <Callout
              variant="warning"
              title="The host could not read the fleet"
            >
              Its fleet source did not answer, so there is no current count to
              plan against. Nothing was prepared or sent. Try again, or check
              the fleet host.{' '}<code class="error-code">
                {refusal.error.code}
              </code>
            </Callout>
          {:else}
            <Callout variant="warning" title="The plan could not be prepared">
              <ErrorMessage
                message={refusal.error.message}
                code={refusal.error.code}
              >
                Nothing was prepared or sent.
              </ErrorMessage>
            </Callout>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  {#if plan !== undefined && open}
    <Drawer
      bind:open
      title={drawerTitle}
      placement={sheet.current ? 'bottom' : 'right'}
      modal={sheet.current}
      surface="default"
      size={medium.current ? 'sm' : 'md'}
      data-fleet-review=""
    >
      <div class="review" data-fleet-stage={stage}>
        {#if stage === 'review'}
          <dl class="facts">
            <div>
              <dt>Change</dt>
              <dd>{changeWords(plan)}</dd>
            </div>
            <div>
              <dt>Revision</dt>
              <dd><code>{plan.observed.revision}</code></dd>
            </div>
            <div>
              <dt>Prepared</dt>
              <dd>{preparedWords(plan)}</dd>
            </div>
          </dl>
          {#if plan.desired.replicas === 0}
            <Callout
              variant="warning"
              title="Zero replicas leaves nothing to poll this queue"
            >
              Open runs on <code>{taskQueue}</code> make no progress until a Worker
              polls it again.
            </Callout>
          {/if}
          <div class="list">
            <h3>If you apply it</h3>
            <ul>
              {#if change === 0}
                <li>
                  Nothing is sent to the host, because the fleet already has
                  {plural(plan.desired.replicas)} at this revision.
                </li>
              {:else}
                <li>
                  The host sets <code>{plan.observed.fleetId}</code> to
                  {plural(plan.desired.replicas)}, only if its revision is still
                  <code>{plan.observed.revision}</code>. Replicas start or stop
                  on the host's own schedule.
                </li>
              {/if}
              <li>
                It does not change slots, rate limits or routing, and it does
                not show that this count clears a backlog.
              </li>
            </ul>
          </div>
          <Collapsible variant="flat" trigger="Technical details">
            <dl class="facts">
              <div>
                <dt>
                  Digest <CopyButton
                    value={plan.digest}
                    label="Copy the plan digest"
                    copiedLabel="Digest copied"
                  />
                </dt>
                <dd><code title={plan.digest}>{short(plan.digest)}</code></dd>
              </div>
              <div>
                <dt>
                  Signature <CopyButton
                    value={plan.signature}
                    label="Copy the plan signature"
                    copiedLabel="Signature copied"
                  />
                </dt>
                <dd>
                  <code title={plan.signature}>{short(plan.signature)}</code>
                </dd>
              </div>
            </dl>
          </Collapsible>
        {:else if stage === 'applying'}
          <Text variant="caption" as="p" role="status">
            Sending the reviewed plan to the fleet host.
          </Text>
        {:else if stage === 'failed' && failure !== undefined}
          <div data-fleet-failure={failure.code}>
            <Callout
              variant="warning"
              title={failure.sent ? 'Unknown, check the fleet' : failure.title}
            >
              {failure.sent
                ? `${failure.title}. Outcome: unknown.`
                : 'Nothing was sent to the host (outcome: not-dispatched).'}
              {failure.again}{' '}<code class="error-code">{failure.code}</code>
              {#snippet action()}{#if !failure?.sent}<Button
                    variant="secondary"
                    size="sm"
                    label="Prepare a new plan"
                    onclick={again}
                  />{/if}{/snippet}
            </Callout>
          </div>
        {:else if stage === 'applied'}
          <div data-fleet-applied>
            {#if change === 0}
              <Callout variant="success" title="Completed with no change">
                The fleet already had {plural(plan.desired.replicas)} at revision
                <code>{plan.observed.revision}</code>, so nothing was sent.
              </Callout>
            {:else}
              <Callout
                variant="success"
                title="The host accepted the new count"
              >
                That is the host's acknowledgement, not proof that Workers are
                polling yet.
              </Callout>
            {/if}
          </div>
        {/if}
      </div>

      {#snippet footer()}
        {#if stage === 'review' && plan !== undefined}
          <div class="apply">
            <p class="note">Changes your worker fleet, outside Temporal.</p>
            <InlineConfirmFlow
              label={change === 0
                ? 'Apply plan: keep this count'
                : `Apply plan: set ${plural(plan.desired.replicas)}`}
              armedLabel="Press again to apply"
              armedHint="Sends the reviewed digest as the confirmation"
              requestKey={`fleet-${generation}`}
              destructive={plan.desired.replicas === 0}
              onConfirm={() => void apply()}
            />
          </div>
        {:else if stage !== 'applying'}
          <Button
            variant="secondary"
            label="Close"
            onclick={() => (open = false)}
          />
        {/if}
      {/snippet}
    </Drawer>
  {/if}
</div>

<style>
  .fleet {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-4);
    justify-items: start;
  }
  /* A notice takes the column's width: a grid item that sizes to its content would wrap it to a column of letters. */
  .notice {
    justify-self: stretch;
    min-inline-size: 0;
  }
  .field {
    inline-size: 20rem;
    max-inline-size: 100%;
  }
  .prepare {
    display: flex;
    max-inline-size: 100%;
    flex-wrap: wrap;
    gap: var(--cinder-space-3) var(--cinder-space-4);
    align-items: center;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
  .review {
    display: grid;
    gap: var(--cinder-space-5);
  }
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
  dd {
    margin: 0;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .list {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .list h3 {
    margin: 0;
    font-size: var(--cinder-text-base);
    font-weight: 600;
  }
  .list ul {
    margin: 0;
    padding-inline-start: var(--cinder-space-5);
    display: grid;
    gap: var(--cinder-space-2);
    max-inline-size: 75ch;
  }
  .apply {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
    justify-content: flex-end;
    inline-size: 100%;
  }
  .note {
    flex: 1 1 12rem;
    margin: 0;
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
</style>

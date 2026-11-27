<script lang="ts">
  // One standalone Nexus operation, a Nexus call started without a workflow: where it is, what went
  // in and what came out, and the actions that apply to it. Cancel and terminate apply while it is
  // open and delete once it has closed; each goes through a reviewed plan, or through the host's
  // direct path where the host allows one. Standalone Nexus has its own server switch, separate
  // from standalone activities, so a server can enable one and not the other.
  import {
    DescriptionList,
    PageHeader,
    Section,
    Skeleton,
    Spotlight,
    StatusDot,
    Text,
    Timeline,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import Footnote from '../../components/footnote.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import ReviewOpener from '../../components/review-opener.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
  import { localTime } from '../../lib/time.js';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
  import InputAndResult from './components/input-and-result.svelte';
  import ReviewAction from './components/review-action.svelte';
  import { actionRequest } from './lib/actions.js';
  import {
    callbackAddresses,
    endpointName,
    headline,
    historyEntries,
    isClosed,
    isOpen,
    operationPhase,
    phaseLooks,
    serviceAndOperation,
  } from './lib/operation-facts.js';
  import { newRequestId } from './lib/request-id.js';
  import {
    actionOperations,
    describeOperation,
    type OperationAction,
    type OperationDescription,
  } from './operations.js';
  import { createResultPoll } from './resources/result-poll.svelte.js';

  let { operationId, runId }: { operationId: string; runId: string } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);

  const detail = createReadOperation({
    operation: describeOperation,
    transport,
    scope,
    readInput: () => ({
      namespace: namespace ?? '',
      operationId,
      runId,
      includeInput: true,
    }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => detail.activate());

  const description = $derived<OperationDescription | undefined>(
    detail.result?.data,
  );
  const phase = $derived(
    description === undefined ? undefined : operationPhase(description.info),
  );
  const refreshDetail = () => detail.refresh().catch(() => undefined);
  /** The read is in flight: the page keeps its shape with placeholders until it answers. */
  const loading = $derived(
    namespace !== undefined &&
      description === undefined &&
      detail.initialError === undefined,
  );
  /** A server that does not run the feature answers with one of these, and the page names the feature. */
  const gated = $derived(
    detail.initialError?.code === 'UNSUPPORTED' ||
      detail.initialError?.code === 'DISABLED',
  );

  // The result is watched once the operation has been described, and again for a new scope or run.
  const poll = createResultPoll();
  let readResultAgain = $state(0);
  const described = $derived(description !== undefined);
  $effect(() => {
    void readResultAgain;
    void scopeKeyOf(transport(), host().scope);
    const reading = { operationId, runId };
    if (!described || namespace === undefined) return;
    return untrack(() =>
      poll.watch({
        transport: transport(),
        namespace,
        ...reading,
        onPending: () => void refreshDetail(),
        onCompleted: () => void refreshDetail(),
      }),
    );
  });

  // What `connection.capabilities` says about each action on this exact run. The id here only
  // proposes the call, and each review makes its own.
  const proposedRequestId = newRequestId();
  const actions: OperationAction[] = ['cancel', 'terminate', 'delete'];
  const target = $derived({
    namespace: namespace ?? '',
    operationId,
    runId,
  });
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () =>
      actions.map((action) => {
        const request = actionRequest(action, target, proposedRequestId);
        return { operation: request.operation, input: request.input };
      }),
  });
  $effect(() => capabilities.resource.activate());
  const kindOf = (action: OperationAction): CapabilityKind | undefined =>
    capabilities.verdict(actionOperations[action].descriptor.id)?.kind;
  /** A plan-only host still offers the action: every action here already starts from a plan. */
  const held = (action: OperationAction) => {
    const kind = kindOf(action);
    return (
      kind !== undefined &&
      capabilityCopy[kind].blocks &&
      kind !== 'plan-required'
    );
  };
  const heldReasons = $derived.by(() => {
    const byKind = new Map<CapabilityKind, OperationAction[]>();
    for (const action of actions) {
      const kind = kindOf(action);
      if (kind === undefined || !held(action)) continue;
      byKind.set(kind, [...(byKind.get(kind) ?? []), action]);
    }
    return [...byKind].map(([kind, names]) => ({ kind, names }));
  });

  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: () => void refreshDetail(),
  });
  $effect(() => () => commands.dispose());

  let reviewing = $state<
    | {
        action: OperationAction;
        requestId: string;
        reviewed: OperationDescription;
      }
    | undefined
  >();
  function review(action: OperationAction) {
    if (description === undefined) return;
    reviewing = { action, requestId: newRequestId(), reviewed: description };
  }
  // A page that read the operation again after an apply and found it gone says so.
  const gone = $derived(
    detail.refreshError?.code === 'NOT_FOUND' ? ('gone' as const) : undefined,
  );
  const current = () => gone ?? description;

  function directFor(action: OperationAction, requestId: string) {
    const kind = kindOf(action);
    const dispatch =
      kind === 'plan-required'
        ? ('review-plan-required' as const)
        : kind === 'available' || kind === 'preview'
          ? ('direct' as const)
          : undefined;
    if (dispatch === undefined) return undefined;
    const request = actionRequest(action, target, requestId);
    const operation = actionOperations[action];
    return {
      dispatch,
      run: () =>
        commands.run(
          operation as never,
          request.input as never,
          operation.reference(request.input as never, transport().context),
        ),
    };
  }

  const view = $derived(
    description === undefined ? undefined : headline(description),
  );
  const entries = $derived(
    description === undefined ? [] : historyEntries(description),
  );
  const pending = $derived(
    phase === 'backing-off' && view !== undefined
      ? `${view.value}. The result appears here when the operation completes.`
      : 'The result appears here when the operation completes.',
  );

  const endpoint = $derived(
    description === undefined
      ? undefined
      : endpointName(description.info.observation),
  );
  const endpointsHref = $derived(
    resolveLink(host().links, 'nexus-endpoints', {
      connectionId: host().scope.connectionId,
    }),
  );
  const namespaceHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'attention', {
          connectionId: host().scope.connectionId,
          namespace,
        }),
  );
  const callbacks = $derived(
    description === undefined
      ? []
      : callbackAddresses(description.completionCallbacks),
  );
  const items = $derived.by<DescriptionListItem[]>(() => {
    if (description === undefined) return [];
    const observation = description.info.observation;
    const service = serviceAndOperation(observation);
    return [
      ...(endpoint === undefined
        ? []
        : [
            {
              term: 'Endpoint',
              definition: { type: 'code' as const, value: endpoint },
              ...(endpointsHref === undefined ? {} : { href: endpointsHref }),
            },
          ]),
      ...(service === undefined
        ? []
        : [
            {
              term: 'Service and operation',
              definition: { type: 'code' as const, value: service },
            },
          ]),
      ...(namespace === undefined
        ? []
        : [
            {
              term: 'Namespace',
              definition: { type: 'code' as const, value: namespace },
              ...(namespaceHref === undefined ? {} : { href: namespaceHref }),
            },
          ]),
      {
        term: 'Callback',
        definition:
          callbacks.length === 0
            ? { type: 'empty' as const, label: 'None, started directly' }
            : callbacks.join(', '),
      },
      { term: 'Run ID', definition: { type: 'code' as const, value: runId } },
    ];
  });
</script>

<PageHeader
  headingLevel={1}
  title={identifier as Snippet}
  titleText={operationId}
  description={summary as Snippet}
>
  {#snippet status()}
    {#if phase !== undefined}
      <StatusDot
        status={phaseLooks[phase].dot}
        label={phaseLooks[phase].word}
        labelVisible
      />
    {:else if loading}
      <!-- The status word is held in its own metrics, invisible, with a bar over it, so the header
           is as tall while the read is out as it is once it answers. -->
      <span class="status-hold" aria-hidden="true">
        <StatusDot status="neutral" label="Waiting for a worker" labelVisible />
        <Skeleton width="5rem" height="0.75rem" />
      </span>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if !gated && detail.initialError === undefined}
      <div
        class="actions"
        role="group"
        aria-label={`Actions on ${operationId}`}
      >
        <ReviewOpener
          label="Review cancel"
          activeLabel="Cancel under review"
          disabled={phase === undefined || !isOpen(phase) || held('cancel')}
          active={reviewing?.action === 'cancel'}
          onclick={() => review('cancel')}
        />
        <ReviewOpener
          label="Review terminate"
          activeLabel="Terminate under review"
          disabled={phase === undefined || !isOpen(phase) || held('terminate')}
          active={reviewing?.action === 'terminate'}
          onclick={() => review('terminate')}
        />
        <ReviewOpener
          label="Review delete"
          activeLabel="Delete under review"
          disabled={phase === undefined || !isClosed(phase) || held('delete')}
          active={reviewing?.action === 'delete'}
          onclick={() => review('delete')}
        />
      </div>
    {/if}
  {/snippet}
</PageHeader>

{#snippet identifier()}<span class="kind">Nexus operation</span><code
    class="identifier"
  >
    {operationId}
  </code>{/snippet}
{#snippet summary()}{#if loading}A standalone Nexus operation on the
    <span class="endpoint-hold" aria-hidden="true">
      <code class="identifier">payments</code>
      <Skeleton width="100%" height="0.75rem" />
    </span> endpoint.{:else if endpoint === undefined}A standalone Nexus
    operation, started without a workflow.{:else}A standalone Nexus operation on
    the
    <code class="identifier">{endpoint}</code> endpoint.{/if}{/snippet}

{#if description !== undefined && phase !== undefined}
  <Text
    variant="caption"
    as="p"
    data-action-note={isOpen(phase) ? 'open' : 'closed'}
  >
    {#if isClosed(phase)}
      It has {phase === 'completed' ? 'completed' : 'closed'}, so there is
      nothing left to cancel or terminate. Deleting it removes its record.
    {:else if isOpen(phase)}
      It is still open, so it cannot be deleted. Cancel or terminate it first.
    {:else}
      Temporal did not report a status, so no action is offered.
    {/if}
  </Text>
{:else if loading}
  <!-- The note is held in its own metrics, invisible, with a bar drawn over it, so the line (two on
       a phone) is already there when the activity arrives and nothing below it moves. -->
  <div class="note-hold" aria-hidden="true">
    <Text variant="caption" as="p">
      It is still open, so it cannot be deleted. Cancel or terminate it first.
    </Text>
    <Skeleton width="55%" height="0.75rem" />
  </div>
{/if}

{#if heldReasons.length > 0}
  <div class="reasons">
    {#each heldReasons as reason (reason.kind)}
      <CapabilityReason
        kind={reason.kind}
        operation={actionOperations[reason.names[0] ?? 'cancel'].descriptor.id}
        appliesTo={reason.names.length > 1 ? reason.names : undefined}
      />
    {/each}
  </div>
{/if}

{#if reviewing !== undefined && namespace !== undefined}
  <ReviewAction
    action={reviewing.action}
    {target}
    requestId={reviewing.requestId}
    reviewed={reviewing.reviewed}
    direct={directFor(reviewing.action, reviewing.requestId)}
    {current}
    onclose={() => (reviewing = undefined)}
    onapplied={async () => {
      await refreshDetail();
    }}
  />
{/if}

{#if namespace === undefined}
  <Text variant="caption" as="p" role="status">
    This page needs a namespace, and the host gave it none.
  </Text>
{:else if description !== undefined && view !== undefined}
  <div class="detail">
    <div class="content page-layout">
      <Spotlight value={view.value} status={view.dot} statusLabel={view.word}>
        {#snippet caveat()}{#if view.caveat}{view.caveat}{/if}{/snippet}
      </Spotlight>
      <Section title="Input and result" level={2}>
        <InputAndResult
          input={description.input}
          result={poll.state}
          {pending}
          closedWord={phase !== undefined && isClosed(phase)
            ? phaseLooks[phase].word
            : 'Failed'}
          onretry={() => (readResultAgain += 1)}
        />
      </Section>
      <Section title="History" level={2}>
        <StateGate
          state={entries.length === 0 ? 'empty' : 'loaded'}
          noun="history"
          shape={{ kind: 'blocks', blocks: [] }}
          empty={{
            kind: 'first-use',
            title: 'No history yet',
            description:
              'Temporal has not reported when this operation was scheduled.',
          }}
        >
          <div class="list-and-note">
            <div class="entries">
              <Timeline
                label="Operation history"
                variant="list"
                entries={entries.map((entry) => ({
                  id: entry.id,
                  datetime: new Date(entry.at).toISOString(),
                  timestamp: localTime(entry.at),
                  title: entry.title,
                  tone: entry.tone,
                }))}
              />
            </div>
            <Footnote>
              Temporal does not record when a handler started the operation, so
              no entry says so.
            </Footnote>
          </div>
        </StateGate>
      </Section>
    </div>
    <aside class="rail" aria-label="Operation details">
      <DescriptionList stack {items} />
    </aside>
  </div>
{:else if detail.initialError}
  <ReadFailure
    error={detail.initialError}
    heading="This operation"
    onretry={() => void detail.refresh().catch(() => undefined)}
  />
{:else}
  <div class="detail">
    <StateGate
      state="loading"
      noun="the operation"
      shape={{
        kind: 'blocks',
        spaced: true,
        blocks: [
          { height: [64, 64], lines: 2, as: 'spotlight' },
          { height: [137, 210], lines: 2, as: 'section', cards: 2 },
          { height: [161, 187], lines: 3, as: 'section', cards: 1 },
        ],
      }}
    />
    <aside class="rail" aria-label="Operation details">
      <StateGate
        state="loading"
        noun="the operation details"
        shape={{ kind: 'blocks', blocks: [{ height: [312, 293], lines: 5 }] }}
      />
    </aside>
  </div>
{/if}

<style>
  .reasons {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .status-hold {
    position: relative;
    display: inline-flex;
  }
  .status-hold :global(.cinder-status-dot) {
    visibility: hidden;
  }
  .status-hold :global(.cinder-skeleton) {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: 0;
    transform: translateY(-50%);
  }
  .note-hold {
    position: relative;
  }
  .note-hold :global(p) {
    visibility: hidden;
  }
  .note-hold :global(.cinder-skeleton) {
    position: absolute;
    inset-block-start: 0.3rem;
    inset-inline-start: 0;
  }
  /* The endpoint is not known while the read is out, so a bar stands over a name of the usual length where it will be and the
     sentence around it is the one the page ends with. */
  .endpoint-hold {
    position: relative;
    display: inline-block;
  }
  .endpoint-hold code {
    visibility: hidden;
  }
  .endpoint-hold :global(.cinder-skeleton) {
    position: absolute;
    inset-block-start: 50%;
    inset-inline: 0;
    transform: translateY(-50%);
  }
  .kind {
    display: block;
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
    font-weight: var(--cinder-font-normal);
    line-height: var(--cinder-leading-snug);
  }
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: inherit;
  }
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 15rem);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .content {
    min-inline-size: 0;
  }
  .rail {
    min-inline-size: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  /* A button's 44px touch region reaches 22px past its face, so rows of wrapped buttons sit 44px
     apart on a touch screen and no two regions overlap. */
  @media (pointer: coarse) {
    .actions {
      row-gap: var(--cinder-space-5);
    }
  }
  @media (max-width: 1100px) {
    .detail {
      grid-template-columns: minmax(0, 1fr);
      /* Stacked, the rail is a block of the page under the entries, so it sits one block step
         (24px) below them, and not the 28px column gap meant for the space beside them. */
      row-gap: var(--cinder-space-6);
    }
    /* Under the entries the rail is a plain list on the page's own edge, like the callouts and
       tables above it; Cinder's default rows inset their text 12px from it. */
    .rail :global(.cinder-description-list__row) {
      padding-inline: 0;
    }
  }
  /* An entry's time stays beside its title on one line, as in the prototype, where the title keeps
     the timeline's own size and weight so it does not outweigh its time: the timeline lets its header wrap, which dropped
     'PM' onto a line of its own at 390. The title wraps inside its own column instead. */
  .entries :global(.cinder-timeline-item__header) {
    flex-wrap: nowrap;
    align-items: baseline;
  }
  .entries :global(.cinder-timeline-item__time) {
    flex: none;
    white-space: nowrap;
  }
  .entries :global(.cinder-timeline-item__title) {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
</style>

<script lang="ts">
  // The decisions waiting on one workflow type, from its registered approval contract. The type
  // comes from the address. Each run holds one approval request, which `approval.inspect` reads; the
  // head of the queue carries the decision, the rest are listed under it, and the requests that
  // settled (decided, expired or canceled) are listed apart, with who decided as the receipt
  // records. A decision is sent with `approval.decide`, bound to the request's revision and action
  // digest, under one command ID per intent, so sending it again after an unknown outcome records it
  // at most once. The view follows the head run's stream and reads the lists again whenever it
  // speaks. A workflow type with no registered contract has no domain view.
  import {
    Badge,
    Button,
    DataList,
    DescriptionList,
    Link,
    PageHeader,
    Section,
    Segment,
    SegmentedControl,
    Spotlight,
    StackedListItem,
    Text,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    createWorkflowStreamSubscription,
    TemporalOperationError,
  } from 'sempiternal-web';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { contractOf, noManifestCodes, type Outcome } from './lib/contract.js';
  import {
    ageText,
    auditLine,
    outcomeWord,
    stampText,
    typeQuery,
    wireOutcome,
    type DomainItem,
  } from './lib/domain-items.js';
  import { decideApproval, describeApplication } from './operations.js';
  import { createDomainItems } from './resources/domain-items.svelte.js';

  let {
    workflowType,
  }: {
    /** The workflow type the address names. */
    workflowType: string;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);

  // The registered contract: `application.describe` is the one source of declared handlers.
  const manifest = createReadOperation({
    operation: describeApplication,
    transport,
    scope,
    readInput: () => ({ namespace: namespace ?? '' }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => manifest.activate());
  const contract = $derived(
    manifest.result === undefined || namespace === undefined
      ? undefined
      : contractOf(manifest.result.data.workflows, namespace, workflowType),
  );
  /** No manifest at all, or a manifest that does not register this type, leaves no domain view. */
  const unregistered = $derived(
    manifest.initialError !== undefined
      ? noManifestCodes.includes(manifest.initialError.code)
      : manifest.result !== undefined && contract === undefined,
  );
  const manifestFailure = $derived(
    manifest.initialError !== undefined &&
      !noManifestCodes.includes(manifest.initialError.code)
      ? manifest.initialError
      : undefined,
  );

  const items = createDomainItems({
    transport,
    namespace: () => namespace,
    workflowType: () => workflowType,
    registered: () => contract !== undefined,
  });
  $effect(() => {
    if (contract === undefined || namespace === undefined) return;
    void workflowType;
    untrack(() => void items.load());
    // Items that appear without a stream event are found by reading again now and then.
    const timer = setInterval(() => void items.load(), 30_000);
    return () => {
      clearInterval(timer);
      items.dispose();
    };
  });

  const ready = $derived(
    items.state.state === 'ready' ? items.state : undefined,
  );
  const decided = $derived(ready?.decided ?? []);
  /** The head of the queue: the readable item that has waited longest. */
  const waitingAll = $derived(ready?.waiting ?? []);
  // The head is the oldest request that can be decided. When none can be read, the oldest waiting
  // run still heads the queue, so the page says it waits rather than that nothing does.
  const head = $derived(
    waitingAll.find((item) => item.binding !== undefined) ?? waitingAll[0],
  );
  const next = $derived(waitingAll.filter((item) => item !== head));

  let now = $state(Date.now());
  $effect(() => {
    void ready;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(timer);
  });

  // The head run's stream says when something about it changed; the lists are then read again.
  let live = $state<'following' | 'unavailable'>('following');
  const headKey = $derived(head === undefined ? undefined : head.runId);
  $effect(() => {
    const execution = untrack(() => head?.execution);
    if (headKey === undefined || execution === undefined) return;
    live = 'following';
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      while (!signal.aborted) {
        const subscription = createWorkflowStreamSubscription(
          transport(),
          execution,
        );
        try {
          for await (const frame of subscription.observe(undefined, {
            signal,
          })) {
            if (signal.aborted) return;
            void items.load();
            if (frame.state === 'closed') return;
          }
        } catch {
          if (!signal.aborted) live = 'unavailable';
          return;
        }
        // A stream that drained or was cut is followed again after a short wait.
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    })();
    return () => controller.abort();
  });

  // One command ID per intent: the same run, revision and outcome reuse it, so a decision sent
  // again after a timeout or an unknown outcome is the same command and is recorded at most once.
  const commandIds = new Map<string, string>();
  const commandFor = (item: DomainItem, outcome: Outcome) => {
    const key = JSON.stringify([
      item.runId,
      item.binding?.revision,
      item.binding?.actionDigest,
      outcome,
    ]);
    let commandId = commandIds.get(key);
    if (commandId === undefined) {
      commandId = crypto.randomUUID();
      commandIds.set(key, commandId);
    }
    return commandId;
  };
  const decisionInput = (item: DomainItem, outcome: Outcome) =>
    item.binding === undefined
      ? undefined
      : {
          execution: item.execution,
          ...item.binding,
          outcome: wireOutcome(outcome),
          commandId: commandFor(item, outcome),
        };

  // What `connection.capabilities` reports for a decision, fixed when the first head is known.
  let proposed: { key: string; input: unknown } | undefined;
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () => {
      if (head?.binding === undefined || contract === undefined) return [];
      if (proposed?.key !== workflowType)
        proposed = {
          key: workflowType,
          input: {
            execution: head.execution,
            ...head.binding,
            outcome: 'approved',
            commandId: crypto.randomUUID(),
          },
        };
      return [
        { operation: decideApproval.descriptor.id, input: proposed.input },
      ];
    },
  });
  $effect(() => capabilities.resource.activate());
  const heldKind = $derived.by(() => {
    if (contract === undefined) return undefined;
    const kind = capabilities.verdict(decideApproval.descriptor.id)?.kind;
    return kind !== undefined && capabilityCopy[kind as CapabilityKind].blocks
      ? (kind as CapabilityKind)
      : undefined;
  });
  const heldOperation = decideApproval.descriptor.id;

  const settled = (read: { result: unknown; initialError: unknown }): boolean =>
    read.result !== undefined || read.initialError !== undefined;
  const pending = $derived(
    namespace !== undefined &&
      (!settled(manifest) ||
        (contract !== undefined &&
          (items.state.state === 'loading' ||
            (head?.binding !== undefined && !settled(capabilities.resource))))),
  );
  let drawnFor = $state<string | undefined>();
  $effect(() => {
    if (!pending && namespace !== undefined) drawnFor = workflowType;
  });
  const loading = $derived(pending && drawnFor !== workflowType);

  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: () => void items.load(),
  });
  $effect(() => () => commands.dispose());

  let filter = $state('waiting');
  let sending = $state<undefined | Outcome>();
  let result = $state<undefined | { text: string; code?: string }>();
  $effect(() => {
    void workflowType;
    result = undefined;
    filter = 'waiting';
  });

  /** What the page says when a decision is refused, by the stable failure type the host reports. */
  const refusalText = (
    item: DomainItem,
    word: string,
    failureType: unknown,
  ): string => {
    switch (failureType) {
      case 'DecisionConflict':
        return `${item.id} was decided by someone else a moment ago, so your ${word} decision was not recorded.`;
      case 'StaleRevision':
      case 'ActionMismatch':
        return `${item.id} changed after it was shown, so your ${word} decision was not recorded. Review it again.`;
      case 'ExpiredDecision':
        return `${item.id} expired before your ${word} decision arrived, so it was not recorded.`;
      case 'ApprovalCanceled':
        return `${item.id} was withdrawn, so your ${word} decision was not recorded.`;
      case 'ApprovalClosed':
        return `${item.id} has closed, so your ${word} decision was not recorded.`;
      default:
        return `The workflow refused the ${word} decision for ${item.id}, so it was not recorded.`;
    }
  };

  async function decide(outcome: Outcome) {
    if (head === undefined || sending !== undefined) return;
    const item = head;
    const input = decisionInput(item, outcome);
    if (input === undefined) return;
    const word = outcomeWord(outcome);
    sending = outcome;
    result = undefined;
    try {
      const { receipt } = await commands.run(
        decideApproval,
        input,
        decideApproval.reference(input, transport().context),
        undefined,
        `${outcome === 'Approved' ? 'Approve' : 'Reject'} ${item.id}`,
      );
      result = {
        text: `${outcome} ${item.id}. The ${word} decision was recorded as ${receipt.reviewer}.`,
      };
    } catch (cause) {
      const detail =
        cause instanceof TemporalOperationError ? cause.detail : undefined;
      void items.load();
      if (
        detail?.code === 'UNKNOWN_OUTCOME' ||
        detail?.code === 'DEADLINE_EXCEEDED'
      )
        result = {
          text: `It is not known whether the ${word} decision for ${item.id} was recorded. Sending it again is safe: it is the same command, and it is recorded at most once.`,
          code: detail.code,
        };
      else if (detail?.code === 'CONFLICT' || detail?.code === 'INVALID_INPUT')
        result = {
          text: refusalText(item, word, detail.details?.failureType),
          code: String(detail.details?.failureType ?? detail.code),
        };
      else if (detail?.code === 'FORBIDDEN')
        result = {
          text: `You may not decide ${item.id}, so the ${word} decision was not sent.`,
          code: detail.code,
        };
      else if (detail?.code === 'UNAUTHENTICATED')
        result = {
          text: `The ${word} decision for ${item.id} needs a signed-in reviewer, so it was not sent.`,
          code: detail.code,
        };
      else
        result = {
          text: `The ${word} decision for ${item.id} was not sent. Try again.`,
          code: detail?.code ?? 'UNAVAILABLE',
        };
    } finally {
      sending = undefined;
    }
  }

  const link = (id: 'executions' | 'run-now', parameters: object) =>
    resolveLink(host().links, id, {
      connectionId: host().scope.connectionId,
      namespace: namespace ?? '',
      ...parameters,
    } as never);
  const executionsHref = $derived.by(() => {
    const base = link('executions', {});
    return base === undefined
      ? undefined
      : `${base}?query=${encodeURIComponent(typeQuery(workflowType))}`;
  });
  const runHref = (item: DomainItem) =>
    link('run-now', { workflowId: item.id, runId: item.runId });
  /** `Nov 20, 21:44 UTC, by alice`: when a settled request settled, and who decided it. */
  const settledText = (item: DomainItem) =>
    [
      item.decidedAt === undefined
        ? undefined
        : `${stampText(item.decidedAt)} UTC`,
      item.reviewer === undefined ? undefined : `by ${item.reviewer}`,
    ]
      .filter((part) => part !== undefined)
      .join(', ');
</script>

{#snippet identifier()}<code class="identifier">
    {workflowType}
  </code>{/snippet}

{#snippet itemsDescription()}{filter === 'decided'
    ? 'Requests already settled'
    : 'Requests waiting for a decision'}. Workflow type
  <code>{workflowType}</code>.{/snippet}

<!-- A type with no domain view has no items, so the header does not promise any. -->
<PageHeader
  headingLevel={1}
  title={identifier as Snippet}
  titleText={workflowType}
  description={unregistered ||
  namespace === undefined ||
  manifestFailure !== undefined
    ? undefined
    : (itemsDescription as Snippet)}
/>

{#if namespace === undefined}
  <Text variant="caption" as="p" role="status">
    This page needs a namespace, and the host gave it none.
  </Text>
{:else if manifestFailure}
  <ReadFailure
    error={manifestFailure}
    heading="The workflow type's contract"
    onretry={() => void manifest.refresh().catch(() => undefined)}
  />
{:else if unregistered}
  <div data-no-registered-contract>
    <Section title="No domain view for this workflow type" level={2}>
      <Text as="p">
        Its message contract is not registered, so there is nothing to decide
        here.
        {#if executionsHref}<Link href={executionsHref} underline="always">
            See its runs in Executions
          </Link>{/if}
      </Text>
    </Section>
  </div>
{:else if items.state.state === 'failed'}
  <ReadFailure
    error={items.state.error}
    heading="The runs of this workflow type"
    onretry={() => void items.load()}
  />
{:else}
  <StateGate
    state={loading ? 'loading' : 'loaded'}
    noun="items"
    shape={{
      kind: 'blocks',
      spaced: true,
      blocks: [
        { height: [38, 38], lines: 1 },
        { height: [330, 330], lines: 3, as: 'card', fill: true },
        { height: [171, 220], lines: 2, as: 'grouped' },
      ],
    }}
    empty={{
      title: 'Nothing is waiting on you',
      description: 'An item that needs a decision appears here.',
      kind: 'done',
    }}
  >
    <div class="page-layout" data-domain-view={workflowType}>
      <div>
        <SegmentedControl id="item-filter" label="Show" bind:value={filter}>
          <Segment value="waiting">
            Waiting on you ({waitingAll.length})
          </Segment>
          <Segment value="decided">Decided ({decided.length})</Segment>
        </SegmentedControl>
      </div>

      {#if live === 'unavailable' && filter === 'waiting'}
        <Text variant="caption" as="p" data-live-unavailable>
          This page cannot follow the run live, so it reads again every thirty
          seconds.
        </Text>
      {/if}

      {#if filter === 'waiting'}
        {#if head}
          <div class="head" data-head={head.id}>
            <Spotlight
              value={head.summary}
              status="warning"
              statusLabel={head.waitingSince === undefined
                ? 'Waiting'
                : `Waiting ${ageText(head.waitingSince, now)}`}
            />
            <DescriptionList
              stack
              items={[
                {
                  term: 'Run',
                  definition: { type: 'code', value: head.id },
                  ...(runHref(head) === undefined
                    ? {}
                    : { href: runHref(head) }),
                },
                ...head.facts,
              ] as never}
            />
            {#if head.audit.length > 0}
              <div class="audit">
                <Text variant="caption" as="p" id="head-audit">History</Text>
                <ol aria-labelledby="head-audit" data-audit>
                  {#each head.audit as entry (entry.eventId)}
                    <li>
                      <Text variant="caption" as="span">
                        {auditLine(entry)}
                      </Text>
                    </li>
                  {/each}
                </ol>
                {#if !head.historyComplete}
                  <Text variant="caption" as="p" data-history-incomplete>
                    History could not be read to its end, so entries may be
                    missing.
                  </Text>
                {/if}
              </div>
            {/if}
            {#if head.binding === undefined}
              <Text variant="caption" as="p" data-not-readable>
                This run's approval request could not be read, so it cannot be
                decided here.
              </Text>
            {/if}
            {#if heldKind !== undefined}
              <CapabilityReason kind={heldKind} operation={heldOperation} />
            {/if}
            <div class="decision">
              <Button
                variant="primary"
                label="Approve"
                disabled={sending !== undefined ||
                  heldKind !== undefined ||
                  head.binding === undefined}
                onclick={() => void decide('Approved')}
              />
              <Button
                variant="secondary"
                label="Reject"
                disabled={sending !== undefined ||
                  heldKind !== undefined ||
                  head.binding === undefined}
                onclick={() => void decide('Rejected')}
              />
              {#if sending}
                <Text variant="caption" as="span">
                  Sending the {outcomeWord(sending)} decision
                </Text>
              {/if}
            </div>
          </div>
        {:else}
          <Text as="p" data-nothing-waiting>
            Nothing is waiting on you.
            {#if executionsHref}<Link href={executionsHref} underline="always">
                See all runs
              </Link>{/if}
          </Text>
        {/if}
        {#if result}
          <Text as="p" role="status" data-decision-result>
            {result.text}{#if result.code}{' '}<code class="error-code">
                {result.code}
              </code>{/if}
          </Text>
        {/if}
        {#if next.length > 0}
          <Section title="Next" level={2}>
            <div class="next">
              <DataList items={next} key={(item: DomainItem) => item.runId}>
                {#snippet children(item: DomainItem)}
                  <StackedListItem href={runHref(item)}>
                    {#snippet title()}<span class="line">
                        <strong>{item.summary}</strong>
                      </span>{/snippet}
                    {#snippet meta()}<span class="line">
                        {#if !item.readable}
                          <Badge size="sm" variant="warning">
                            Not readable
                          </Badge>
                        {/if}
                        {#if item.waitingSince !== undefined}
                          <span>
                            Waiting {ageText(item.waitingSince, now)}
                          </span>
                        {/if}
                      </span>{/snippet}
                  </StackedListItem>
                {/snippet}
              </DataList>
            </div>
          </Section>
        {/if}
      {:else if decided.length > 0}
        <div class="next" data-decided-list>
          <DataList items={decided} key={(item: DomainItem) => item.runId}>
            {#snippet children(item: DomainItem)}
              <StackedListItem href={runHref(item)}>
                {#snippet title()}<span class="line">
                    <strong>{item.summary}</strong>
                  </span>{/snippet}
                {#snippet meta()}<span class="line">
                    <StatusBadge word={item.outcome ?? 'Decided'} />
                    {#if settledText(item) !== ''}
                      <span>{settledText(item)}</span>
                    {/if}
                    {#if item.reason !== undefined}
                      <span data-decision-reason>{item.reason}</span>
                    {/if}
                  </span>
                  {#if item.audit.length > 0}
                    <span class="trail" data-audit>
                      {item.audit
                        .map(auditLine)
                        .join(' · ')}{item.historyComplete
                        ? ''
                        : ' · History not read to its end'}
                    </span>
                  {/if}{/snippet}
              </StackedListItem>
            {/snippet}
          </DataList>
        </div>
        <Text variant="caption" as="p">
          Each request as it settled, with the reviewer its receipt records and
          what History holds for it.
        </Text>
      {:else}
        <Text as="p" data-nothing-decided>
          Nothing has been decided yet.
          {#if executionsHref}<Link href={executionsHref} underline="always">
              See all runs
            </Link>{/if}
        </Text>
      {/if}
    </div>
  </StateGate>
{/if}

<style>
  code {
    font-family: var(--cinder-font-mono);
  }
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: inherit;
    overflow-wrap: anywhere;
  }
  .head {
    display: grid;
    gap: var(--cinder-space-4);
    max-inline-size: 44rem;
  }
  .decision {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
    justify-content: flex-start;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .next {
    margin-inline: calc(var(--cinder-space-4) * -1);
  }
  .trail {
    display: block;
    margin-block-start: var(--cinder-space-1);
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  .audit ol {
    display: grid;
    gap: var(--cinder-space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>

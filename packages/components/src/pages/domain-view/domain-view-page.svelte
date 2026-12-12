<script lang="ts">
  // The decisions waiting on one workflow type, from its registered contract. The type comes from
  // the address; the contract names a query that reports each run's decision and its version, and
  // the update that decides it against that version. The head of the queue carries the decision,
  // the rest are listed under it, and the closed runs are the decided ones. The view follows the head run's
  // stream and reads the lists again whenever it speaks, so a decision someone else made shows up
  // without a reload. A workflow type with no registered contract has no domain view.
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
    decisionArguments,
    itemOf,
    noArguments,
    outcomeWord,
    stampText,
    typeQuery,
    type DomainItem,
  } from './lib/domain-items.js';
  import {
    describeApplication,
    queryWorkflow,
    updateWorkflow,
  } from './operations.js';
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
    query: () => contract?.query,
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
  const head = $derived(
    waitingAll.find((item) => item.readable && !item.pending) ??
      waitingAll.find((item) => item.readable),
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

  // What `connection.capabilities` reports for a decision, fixed when the first head is known.
  let proposed: { key: string; input: unknown } | undefined;
  const messageInput = (item: DomainItem, outcome: Outcome, version: number) =>
    contract === undefined
      ? undefined
      : {
          execution: item.execution,
          updateId: crypto.randomUUID(),
          name: contract.decide,
          arguments: decisionArguments(version, outcome),
          waitFor: 'accepted' as const,
        };
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () => {
      if (head === undefined || contract === undefined) return [];
      if (proposed?.key !== workflowType)
        proposed = {
          key: workflowType,
          input: messageInput(head, 'Approved', head.version ?? 1),
        };
      return [
        { operation: updateWorkflow.descriptor.id, input: proposed.input },
      ];
    },
  });
  $effect(() => capabilities.resource.activate());
  const heldKind = $derived.by(() => {
    if (contract === undefined) return undefined;
    const kind = capabilities.verdict(updateWorkflow.descriptor.id)?.kind;
    return kind !== undefined && capabilityCopy[kind as CapabilityKind].blocks
      ? (kind as CapabilityKind)
      : undefined;
  });
  const heldOperation = updateWorkflow.descriptor.id;

  const settled = (read: { result: unknown; initialError: unknown }): boolean =>
    read.result !== undefined || read.initialError !== undefined;
  const pending = $derived(
    namespace !== undefined &&
      (!settled(manifest) ||
        (contract !== undefined &&
          (items.state.state === 'loading' ||
            (head !== undefined && !settled(capabilities.resource))))),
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
  /** The runs decided from this page, so the decided list says `you` for them. */
  let mine = $state<string[]>([]);
  let sending = $state<undefined | Outcome>();
  let result = $state<undefined | { text: string; code?: string }>();
  /** A decision whose outcome is not known is never sent again from here. */
  let unknownFor = $state<string | undefined>();
  $effect(() => {
    void workflowType;
    mine = [];
    result = undefined;
    unknownFor = undefined;
    filter = 'waiting';
  });

  const decidedFirst = (item: DomainItem, word: string, verb: string) =>
    `${item.id} was decided by someone else a moment ago, so your ${word} decision was ${verb}.`;

  async function decide(outcome: Outcome) {
    if (head === undefined || sending !== undefined || contract === undefined)
      return;
    const item = head;
    const word = outcomeWord(outcome);
    sending = outcome;
    result = undefined;
    try {
      // The run is asked once more, so a decision another person made first is found before
      // anything is sent. The version sent is the one the run last reported.
      const fresh = await transport()
        .execute(queryWorkflow, {
          execution: item.execution,
          name: contract.query,
          arguments: noArguments,
        })
        .catch(() => undefined);
      const latest =
        fresh === undefined
          ? undefined
          : itemOf(item.execution, fresh.result, {
              closed: false,
              status: '',
              closeTime: undefined,
            });
      if (
        latest?.readable === true &&
        (latest.outcome !== undefined ||
          latest.pending ||
          latest.version !== item.version)
      ) {
        result = {
          text: decidedFirst(item, word, 'not sent'),
          code: 'CONFLICT',
        };
        void items.load();
        return;
      }
      const version = latest?.version ?? item.version;
      if (version === undefined) return;
      const input = messageInput(item, outcome, version);
      if (input === undefined) return;
      const response = await commands.run(
        updateWorkflow,
        input as never,
        updateWorkflow.reference(input as never, transport().context),
      );
      if (
        response.stage === 'completed' &&
        response.outcome.type === 'failure'
      ) {
        // The gateway answers a refused update as a completed one whose outcome is the workflow's
        // failure; the contract's `DecisionConflict` is a decision made against a stale version.
        const { info } = response.outcome.failure;
        const type = info.type === 'application' ? info.attributes.type : '';
        void items.load();
        result =
          type === 'DecisionConflict'
            ? { text: decidedFirst(item, word, 'not applied'), code: type }
            : {
                text: `The workflow refused the ${word} decision for ${item.id}, so it was not applied.`,
                code: type === '' ? info.type : type,
              };
        return;
      }
      if (response.stage === 'unknown') {
        unknownFor = item.id;
        result = {
          text: `It is not known whether the ${word} decision for ${item.id} was accepted. It is not sent again from here.`,
          code: 'UNKNOWN_OUTCOME',
        };
        return;
      }
      mine = [...mine, item.id];
      result = {
        text:
          response.stage === 'completed'
            ? `${outcome} ${item.id}. The ${word} decision was applied.`
            : `${outcome} ${item.id}. The ${word} decision was accepted and waits to be applied.`,
      };
    } catch (cause) {
      const detail =
        cause instanceof TemporalOperationError ? cause.detail : undefined;
      if (detail?.code === 'UNKNOWN_OUTCOME') {
        unknownFor = item.id;
        result = {
          text: `It is not known whether the ${word} decision for ${item.id} was sent. It is not sent again from here.`,
          code: 'UNKNOWN_OUTCOME',
        };
      } else if (detail?.code === 'CONFLICT' || detail?.code === 'NOT_FOUND') {
        result = {
          text: decidedFirst(item, word, 'not sent'),
          code: detail.code,
        };
        void items.load();
      } else {
        result = {
          text: `The ${word} decision for ${item.id} was not sent. Try again.`,
          code: detail?.code ?? 'UNAVAILABLE',
        };
      }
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
  const decidedBy = (item: DomainItem) => (mine.includes(item.id) ? 'you' : '');
</script>

{#snippet identifier()}<code class="identifier">
    {workflowType}
  </code>{/snippet}

{#snippet itemsDescription()}{filter === 'decided'
    ? 'Items already decided'
    : 'Items waiting for a decision'}. Workflow type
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
            {#if head.pending}
              <Text variant="caption" as="p" data-decision-reserved>
                A decision is reserved on this run and waits to be applied, so
                it cannot be decided again until then.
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
                  head.pending ||
                  unknownFor === head.id}
                onclick={() => void decide('Approved')}
              />
              <Button
                variant="secondary"
                label="Reject"
                disabled={sending !== undefined ||
                  heldKind !== undefined ||
                  head.pending ||
                  unknownFor === head.id}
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
                        {:else if item.pending}
                          <Badge size="sm" variant="neutral">
                            Decision reserved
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
                    {#if item.decidedAt !== undefined || decidedBy(item) !== ''}
                      <span>
                        {#if item.decidedAt !== undefined}{stampText(
                            item.decidedAt,
                          )} UTC{/if}{#if decidedBy(item) !== ''}{item.decidedAt !==
                          undefined
                            ? ', '
                            : ''}by {decidedBy(item)}{/if}
                      </span>
                    {/if}
                  </span>{/snippet}
              </StackedListItem>
            {/snippet}
          </DataList>
        </div>
        <Text variant="caption" as="p">
          From closed runs, with the outcome each run reports. This visit's
          decisions say you; search does not say who decided a closed run.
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
</style>

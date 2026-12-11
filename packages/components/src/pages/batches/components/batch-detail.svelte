<script lang="ts">
  // One batch job, read from `batch.describe` for that id: its state, how far it has got, what it
  // does to which runs and who started it. The header's line opens with the operation and says when
  // it started, and the facts name it again. A running job can be stopped, from a reviewed plan. The
  // write receipt sits under the facts, where the write is. A job Temporal still reports as
  // running after a stop was accepted reads `Stopping`, because the stop has not taken effect yet.
  import {
    Badge,
    Breadcrumbs,
    Collapsible,
    DescriptionList,
    Meter,
    PageHeader,
    Skeleton,
    Text,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import { type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import type { OperationPlan } from 'sempiternal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import PlanReview from '../../../components/plan-review.svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import {
    describeOperationPlan,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { capabilityCopy, capabilityKind } from '../../../lib/capability.js';
  import { createCapabilityResource } from '../../../resources/capability-resource.svelte.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import { createReadOperation } from '../../../resources/read-operation.svelte.js';
  import {
    describedBatch,
    handledCount,
    handledText,
    verdictOf,
  } from '../lib/batch-facts.js';
  import { stopRequest } from '../lib/batch-requests.js';
  import {
    isStopping,
    markStopping,
    stoppingKey,
  } from '../lib/stopping.svelte.js';
  import { describeBatch } from '../operations.js';
  import AfterApply from './after-apply.svelte';
  import BatchReceipt from './batch-receipt.svelte';

  let { jobId }: { jobId: string } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace);
  const connectionId = $derived(host().scope.connectionId);

  const detail = createReadOperation({
    operation: describeBatch,
    transport,
    scope: () => host().scope,
    readInput: () => ({ namespace: namespace ?? '', jobId }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => detail.activate());
  const refresh = () => detail.refresh().catch(() => undefined);

  const facts = $derived(
    detail.result === undefined
      ? undefined
      : describedBatch(detail.result.data),
  );
  const key = $derived(stoppingKey(connectionId, namespace ?? '', jobId));
  const phase = $derived(
    facts === undefined
      ? undefined
      : facts.state === 'Running' && isStopping(key)
        ? 'Stopping'
        : facts.state,
  );
  const running = $derived(phase === 'Running' || phase === 'Stopping');
  const loading = $derived(
    namespace !== undefined &&
      detail.result === undefined &&
      detail.initialError === undefined,
  );

  // What `connection.capabilities` reports for stopping. A host that requires a plan says nothing:
  // every stop already goes through one.
  const capabilities = createCapabilityResource({
    transport,
    scope: () => host().scope,
    calls: () =>
      namespace === undefined || !running
        ? []
        : [stopRequest({ namespace, jobId })].map((request) => ({
            operation: request.operation,
            input: request.input,
          })),
  });
  $effect(() => capabilities.resource.activate());
  const capability = $derived(
    capabilities.resource.result?.data.checks[0] === undefined
      ? undefined
      : capabilityKind(capabilities.resource.result.data.checks[0]),
  );
  const held = $derived(
    capability !== undefined &&
      capabilityCopy[capability].blocks &&
      capability !== 'plan-required',
  );

  let reviewing = $state(false);
  const driver = $derived(
    operationPlanDriver({
      request: stopRequest({ namespace: namespace ?? '', jobId }),
    }),
  );
  function describe(plan: OperationPlan): PlanFacts {
    const base = describeOperationPlan(plan);
    const clock = (value: number) =>
      new Date(value).toISOString().slice(11, 16);
    const progress = facts?.progress;
    return {
      ...base,
      items: [
        ...(progress === undefined
          ? []
          : [
              {
                term: 'Handled so far',
                definition: `${handledText(progress)}, ${progress.failed} failed`,
              },
              {
                term: 'Not yet handled',
                definition: String(
                  Math.max(0, progress.total - handledCount(progress)),
                ),
              },
            ]),
        {
          term: 'Prepared',
          definition: `${clock(plan.preparedAt)}, expires ${clock(plan.expiresAt)} UTC`,
        },
      ],
    };
  }
  function closeReview(applied: boolean) {
    reviewing = false;
    if (applied) markStopping(key);
  }
  function report(): string | undefined {
    if (facts === undefined) return undefined;
    return facts.state === 'Running'
      ? `Temporal still reports ${jobId} as running, so the stop has not taken effect yet.`
      : `Temporal shows ${jobId} as ${facts.state.toLowerCase()}.`;
  }

  const listHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'batches', { connectionId, namespace }),
  );
  const executionsBase = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'executions', { connectionId, namespace }),
  );
  const executionsHref = (query: string) =>
    executionsBase === undefined
      ? undefined
      : `${executionsBase}?query=${encodeURIComponent(query)}`;

  const items = $derived.by<DescriptionListItem[]>(() => {
    if (facts === undefined) return [];
    const list: DescriptionListItem[] = [];
    if (facts.operation !== undefined)
      list.push({ term: 'Operation', definition: facts.operation });
    list.push({
      term: 'Runs',
      definition:
        facts.target.type === 'query'
          ? running
            ? 'Whatever the query matches while it runs'
            : 'Whatever the query matched while it ran'
          : facts.target.type === 'exact'
            ? `${facts.target.executions.length.toLocaleString('en-US')} ${facts.target.executions.length === 1 ? 'run' : 'runs'}, frozen at start`
            : 'Not reported by Temporal',
    });
    if (facts.target.type === 'query') {
      const query = facts.target.query;
      const href = executionsHref(query);
      list.push({
        term: 'Query',
        definition: queryText as unknown as Snippet,
        ...(href === undefined ? {} : { href }),
      });
    }
    if (facts.startedBy !== undefined)
      list.push({
        term: 'Started by',
        definition: { type: 'code', value: facts.startedBy },
      });
    if (facts.reason !== undefined)
      list.push({ term: 'Reason', definition: facts.reason });
    return list;
  });
  const queryOf = $derived(
    facts?.target.type === 'query' ? facts.target.query : '',
  );
  const description = $derived(
    facts === undefined
      ? undefined
      : facts.startedAt === undefined
        ? undefined
        : `${facts.operation === undefined ? '' : `${facts.operation}. `}Started ${facts.startedAt} UTC${facts.closedAt === undefined ? '' : `, closed ${facts.closedAt} UTC`}.`,
  );
  const verdict = $derived(
    facts === undefined || phase === undefined
      ? undefined
      : verdictOf(phase, facts.progress.failed),
  );
</script>

{#snippet identifier()}<code class="identifier">
    {jobId}
  </code>{/snippet}
{#snippet queryText()}<code class="query">
    {#each queryOf.split(' ') as word, index (index)}{#if index > 0}{' '}{/if}<span
        class="word"
      >
        {word}
      </span>{/each}
  </code>{/snippet}

{#snippet descriptionHold()}
  <span class="hold-text" aria-hidden="true">
    <span class="ghost">Terminate. Started Nov 20, 21:36 UTC.</span>
    <span class="bar"><Skeleton width="14rem" height="0.75rem" /></span>
  </span>
{/snippet}

<PageHeader
  headingLevel={1}
  title={identifier as Snippet}
  titleText={jobId}
  description={loading ? (descriptionHold as Snippet) : description}
>
  {#snippet breadcrumbs()}
    <Breadcrumbs
      items={[
        {
          label: 'Batches',
          ...(listHref === undefined ? {} : { href: listHref }),
        },
        { label: jobId },
      ]}
    />
  {/snippet}
  {#snippet status()}
    {#if phase !== undefined}<StatusBadge word={phase} />
    {:else if loading}
      <!-- The badge is held in its own metrics, invisible, with a bar over it. -->
      <span class="hold-text" aria-hidden="true">
        <span class="ghost"><StatusBadge word="Running" /></span>
        <span class="bar"><Skeleton width="3.5rem" height="0.75rem" /></span>
      </span>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if phase === 'Running'}
      <ReviewOpener
        label="Stop"
        ariaLabel={`Review stopping ${jobId}`}
        activeLabel="Stop under review"
        active={reviewing}
        disabled={held}
        onclick={() => (reviewing = true)}
      />
    {:else if loading}
      <span aria-hidden="true">
        <Skeleton height="1.5rem" width="2.8rem" />
      </span>
    {/if}
  {/snippet}
</PageHeader>

{#snippet placeholder()}
  <div class="holder">
    <div class="state hold-state">
      <Skeleton height="1.75rem" width="40%" />
      <Skeleton height="0.5rem" width="100%" />
      <Skeleton height="0.8rem" width="45%" />
    </div>
    <div class="detail">
      <div class="content">
        <div class="hold-details">
          {#each [45, 70, 85, 35, 60] as width, index (index)}
            <div class="hold-term">
              <Skeleton height="0.8rem" width="25%" />
              <Skeleton height="1.1rem" width={`${width}%`} />
            </div>
          {/each}
        </div>
        <div class="hold-receipt">
          <Skeleton height="1.25rem" width="9rem" />
        </div>
      </div>
    </div>
  </div>
{/snippet}

{#if namespace === undefined}
  <Text variant="caption" as="p" role="status">
    This page needs a namespace, and the host gave it none.
  </Text>
{:else if detail.initialError && detail.initialError.code !== 'NOT_FOUND'}
  <ReadFailure
    error={detail.initialError}
    heading="This batch"
    onretry={() => void detail.refresh().catch(() => undefined)}
  />
{:else}
  <StateGate
    state={loading ? 'loading' : detail.initialError ? 'empty' : 'loaded'}
    noun={`batch ${jobId}`}
    shape={{ kind: 'blocks', spaced: true, blocks: [] }}
    placeholder={placeholder as Snippet}
    empty={{
      title: 'No batch by this ID',
      description: 'Temporal does not list it.',
      kind: 'not-found',
    }}
  >
    {#if facts !== undefined && phase !== undefined}
      {#if held && capability !== undefined}
        <CapabilityReason kind={capability} operation="batch.stop" viaPlan />
      {/if}

      {#if reviewing}
        <PlanReview
          {driver}
          {describe}
          besideFrom={1100}
          onclose={closeReview}
          copy={{
            title: 'Stop batch',
            resource: jobId,
            action: 'Stop batch',
            operation: 'batch.stop',
            effects: [
              'Asks Temporal to stop the job. Runs already handled stay handled, and the runs it has not reached are left as they are.',
              'Temporal can take a moment to act, so the job can keep running for a short while after the request is accepted.',
            ],
            observed: {
              label: 'Seen in Temporal',
              detail: 'Temporal shows the job as stopped',
            },
          }}
        >
          {#snippet afterApply()}
            <AfterApply
              onapplied={async () => {
                await refresh();
              }}
              {report}
            />
          {/snippet}
          {#snippet extra()}
            <BatchReceipt
              {jobId}
              {namespace}
              writeKind="stop"
              context="review"
            />
          {/snippet}
        </PlanReview>
      {/if}

      <div class="state" data-batch-progress>
        <div class="line">
          <span class="figure">{handledText(facts.progress)} handled</span>
          {#if facts.progress.failed > 0 && verdict === undefined}
            <Badge size="sm" variant="danger">
              {facts.progress.failed} failed
            </Badge>
          {/if}
        </div>
        <Meter
          value={facts.progress.total === 0
            ? 0
            : (handledCount(facts.progress) / facts.progress.total) * 100}
          {verdict}
          ariaLabel={`${jobId} progress`}
        />
        {#if phase === 'Stopping'}
          <Text as="p" data-batch-stopping>
            <strong>Asked to stop.</strong> Temporal still reports the job as running,
            so it has not taken effect yet. It stops handling runs once it applies
            the request.
          </Text>
        {/if}
        {#if facts.progress.failed > 0}
          <Text variant="caption" as="p">
            Temporal reports how many runs failed, not which.
          </Text>
        {/if}
      </div>

      <div class="detail">
        <div class="content">
          <DescriptionList variant="two-column" {items} />
          <div class="receipt" data-write-receipt>
            <Collapsible variant="flat" trigger="Write receipt">
              <BatchReceipt
                {jobId}
                {namespace}
                writeKind={running ? 'stop' : 'start'}
                context="page"
              />
            </Collapsible>
          </div>
        </div>
      </div>
    {/if}
  </StateGate>
{/if}

<style>
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: inherit;
    overflow-wrap: anywhere;
  }
  /* The query breaks at its spaces and nowhere else: each word is drawn whole (a hyphen or a
     parenthesis is not a place to break), and only a word wider than the line itself, which has no
     space to break at, may break, so it never runs past the page. */
  .query {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
  }
  .word {
    display: inline-block;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }
  .state {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
  }
  .figure {
    font-size: var(--cinder-text-lg);
    font-weight: 600;
  }
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .content {
    display: grid;
    gap: var(--cinder-space-5);
    min-inline-size: 0;
  }
  .receipt {
    min-inline-size: 0;
  }
  .holder {
    display: grid;
    gap: var(--cinder-space-6);
  }
  .hold-text {
    position: relative;
    display: inline-flex;
  }
  .ghost {
    visibility: hidden;
  }
  .bar {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: 0;
    transform: translateY(-50%);
  }
  .hold-state {
    min-block-size: 66px;
  }
  /* The facts of a job that selects by a query. The list puts each label beside its value from a
     28rem column up and stacks the two below it, so the held room follows the column's width, not
     the screen's: the heights are the loaded list's, measured from 360 to 1280px. */
  .hold-details {
    display: grid;
    gap: var(--cinder-space-3);
    align-content: start;
    min-block-size: 177.5px;
  }
  .holder {
    container: batch-hold / inline-size;
  }
  @container batch-hold (min-width: 28rem) {
    .hold-term {
      grid-template-columns: 8rem 1fr;
      align-items: center;
    }
  }
  /* Under 640px the query wraps to a second line. */
  @container batch-hold (max-width: 639.98px) {
    .hold-details {
      min-block-size: 197px;
    }
  }
  @container batch-hold (max-width: 27.99rem) {
    .hold-details {
      gap: var(--cinder-space-4);
      min-block-size: 288.5px;
    }
  }
  @container batch-hold (max-width: 319.98px) {
    .hold-details {
      min-block-size: 307.5px;
    }
  }
  .hold-receipt {
    display: grid;
    align-content: center;
    min-block-size: 36px;
  }
  .hold-term {
    display: grid;
    gap: var(--cinder-space-1);
  }
</style>

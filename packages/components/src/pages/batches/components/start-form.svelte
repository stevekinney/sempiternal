<script lang="ts">
  // Starting a batch: a panel directly under the header with the operation, the runs it acts on
  // (a Visibility query with the same Add filter as Executions, or the runs selected there), a
  // required reason, a job id, and whether to freeze the list now or let Temporal evaluate the
  // query while it runs. "Prepare plan" asks the host for the plan (`plan.prepare`) and only a plan
  // that came back is reviewed, in a drawer beside the page. A query too large to freeze, or one
  // that selects no runs, is said here, where the person can change it, and nothing is prepared.
  import {
    Button,
    Callout,
    ChoiceGrid,
    Collapsible,
    FormField,
    Input,
    Link,
    Select,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { operationPlanOperations, type OperationPlan } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import PlanReview from '../../../components/plan-review.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import {
    describeOperationPlan,
    type FactItem,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import {
    operationPlanDriver,
    operationErrorOf,
    type PlanDriver,
  } from '../../../resources/plan-driver.js';
  import { createReadOperation } from '../../../resources/read-operation.svelte.js';
  import { attributeEntries } from '../../executions/lib/query-clauses.js';
  import { catalogFor } from '../../executions/lib/query-parts.js';
  import { searchAttributes } from '../../executions/operations.js';
  import {
    operations,
    selectionQuery,
    startRequest,
    suggestedJobId,
    type Operation,
  } from '../lib/batch-requests.js';
  import BatchReceipt from './batch-receipt.svelte';
  import QueryFilter from './query-filter.svelte';

  let {
    namespace,
    selection,
    oncancel,
    onstarted,
  }: {
    namespace: string;
    /** The workflow ids selected in Executions, when the link carries them. */
    selection: readonly string[];
    oncancel: () => void;
    /** Called once the review closes after an apply, so the list is read again. */
    onstarted: () => void;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const fromExecutions = $derived(selection.length > 0);

  const attributes = createReadOperation({
    operation: searchAttributes,
    transport,
    scope: () => host().scope,
    readInput: () => ({ namespace }),
  });
  $effect(() => attributes.activate());
  const catalog = $derived(
    catalogFor(
      attributes.result === undefined
        ? []
        : attributeEntries(attributes.result.data),
    ),
  );
  const attributeState = $derived<'ready' | 'loading' | 'failed'>(
    attributes.result !== undefined
      ? 'ready'
      : attributes.initialError !== undefined
        ? 'failed'
        : 'loading',
  );

  let operation = $state<Operation>('terminate');
  // svelte-ignore state_referenced_locally
  let query = $state(fromExecutions ? selectionQuery(selection) : '');
  let signalName = $state('');
  let reason = $state('');
  let mode = $state<'freeze' | 'live'>('freeze');
  let jobOverride = $state<string | null>(null);
  const info = $derived(
    operations.find((item) => item.value === operation) ?? operations[0]!,
  );
  const jobId = $derived(jobOverride ?? suggestedJobId(operation, reason));
  const effectiveQuery = $derived(
    fromExecutions ? selectionQuery(selection) : query,
  );
  const effectiveMode = $derived(fromExecutions ? 'freeze' : mode);
  const formKey = $derived(
    JSON.stringify([
      operation,
      effectiveQuery,
      effectiveMode,
      reason,
      signalName,
      jobId,
    ]),
  );
  const reasonMissing = $derived(reason.trim() === '');
  const signalMissing = $derived(
    operation === 'signal' && signalName.trim() === '',
  );
  const queryMissing = $derived(effectiveQuery.trim() === '');

  // The plan, once the host has made one from exactly what the form says. Any change to the form
  // drops it, because the review was made from the old text.
  let prepared = $state.raw<
    | {
        key: string;
        plan: OperationPlan;
        mode: 'freeze' | 'live';
        query: string;
      }
    | undefined
  >();
  let preparing = $state(false);
  let failure = $state.raw<
    | { message: string; code: string; kind: 'too-large' | 'none' | 'other' }
    | undefined
  >();
  $effect(() => {
    void formKey;
    if (prepared !== undefined && prepared.key !== formKey)
      prepared = undefined;
    failure = undefined;
  });

  async function prepare(as: 'freeze' | 'live') {
    if (reasonMissing || signalMissing || queryMissing || preparing) return;
    const key = JSON.stringify([
      operation,
      effectiveQuery,
      as,
      reason,
      signalName,
      jobId,
    ]);
    preparing = true;
    failure = undefined;
    prepared = undefined;
    try {
      const plan = await transport().execute(operationPlanOperations.prepare, {
        request: startRequest({
          namespace,
          jobId,
          reason,
          query: effectiveQuery,
          action: operation,
          signalName,
        }),
        queryMode: as,
      });
      if (as === 'live') mode = 'live';
      prepared = { key, plan, mode: as, query: effectiveQuery };
    } catch (cause) {
      const error = operationErrorOf(cause);
      failure = {
        message: error.message,
        code: error.code,
        kind: /exceeds the bounded batch review/i.test(error.message)
          ? 'too-large'
          : /selected no exact runs/i.test(error.message)
            ? 'none'
            : 'other',
      };
    } finally {
      preparing = false;
    }
  }

  function onclose(applied: boolean) {
    prepared = undefined;
    if (applied) onstarted();
  }

  const driver = $derived.by((): PlanDriver<OperationPlan> | undefined => {
    if (prepared === undefined) return undefined;
    const made = prepared;
    // The host already made this plan from the form; the review shows it and applies it.
    return {
      ...operationPlanDriver({
        request: made.plan.request,
        queryMode: made.mode,
      }),
      prepare: async () => made.plan,
    };
  });

  const executionsBase = $derived(
    resolveLink(host().links, 'executions', {
      connectionId: host().scope.connectionId,
      namespace,
    }),
  );
  const executionsHref = (text: string) =>
    executionsBase === undefined
      ? undefined
      : `${executionsBase}?query=${encodeURIComponent(text)}`;

  const count = (plan: OperationPlan) =>
    plan.selection.type === 'live-query' ? undefined : plan.selection.count;
  const title = (plan: OperationPlan) => {
    const total = count(plan);
    return total === undefined
      ? `${info.verb} the runs the query matches`
      : `${info.verb} ${total.toLocaleString('en-US')} ${total === 1 ? 'run' : 'runs'}`;
  };

  function describe(plan: OperationPlan): PlanFacts {
    const facts = describeOperationPlan(plan);
    const prepared = facts.items.find((item) => item.term === 'Prepared');
    const rest = facts.items.filter((item) => item.term !== 'Prepared');
    const lead: FactItem[] = [
      { term: 'Resource', definition: { type: 'code', value: jobId } },
      { term: 'Reason', definition: reason.trim() },
      ...(operation === 'signal'
        ? [
            {
              term: 'Signal',
              definition: { type: 'code' as const, value: signalName.trim() },
            },
          ]
        : []),
    ];
    const clock = (value: number) =>
      new Date(value).toISOString().slice(11, 16);
    return {
      ...facts,
      items: [
        ...lead,
        ...rest,
        {
          term: prepared?.term ?? 'Prepared',
          definition: `${clock(plan.preparedAt)}, expires ${clock(plan.expiresAt)} UTC`,
        },
      ],
    };
  }

  /** The first runs of a frozen list, which the plan holds as exact executions. */
  const frozenRuns = (plan: OperationPlan | undefined) => {
    const target =
      plan?.request.operation === 'batch.start'
        ? plan.request.input.target
        : undefined;
    return target !== undefined && target.type === 'exact'
      ? target.executions.map((run) => run.workflowId)
      : [];
  };
</script>

<section class="start" aria-labelledby="start-title" data-start-form>
  <Text variant="h3" as="h2" id="start-title">Start a batch</Text>
  <div class="field">
    <Select
      id="batch-operation"
      label="Operation"
      bind:value={operation}
      options={operations.map((item) => ({
        value: item.value,
        label: item.label,
      }))}
    />
  </div>
  {#if operation === 'signal'}
    <div class="field">
      <FormField
        id="batch-signal"
        label="Signal name"
        required
        description="Required. The name the workflows listen for."
      >
        <Input
          id="batch-signal"
          variant="code"
          spellcheck={false}
          aria-required="true"
          bind:value={signalName}
        />
      </FormField>
    </div>
  {/if}
  {#if fromExecutions}
    <Text as="p" data-selected-count>
      <strong>
        {selection.length}
        {selection.length === 1 ? 'run' : 'runs'}
      </strong>
      selected in Executions.
      {#if executionsBase}<Link href={executionsBase} underline="always">
          Change the selection
        </Link>{/if}
    </Text>
  {:else}
    <div class="query">
      <FormField
        id="batch-query"
        label="Runs matching"
        description="A Visibility query. Add a filter below, or edit the text."
      >
        <Input
          id="batch-query"
          variant="code"
          spellcheck={false}
          bind:value={query}
        />
      </FormField>
      <div class="query-actions">
        <QueryFilter
          {catalog}
          attributes={attributeState}
          onretry={() => void attributes.refresh().catch(() => undefined)}
          onadd={(predicate) =>
            (query = query.trim()
              ? `${query.trim()} AND ${predicate}`
              : predicate)}
        />
        {#if executionsHref(query) !== undefined && query.trim() !== ''}
          <Link variant="more" href={executionsHref(query) ?? ''}>
            Open the matches in Executions
          </Link>
        {/if}
      </div>
    </div>
  {/if}
  <div class="field">
    <FormField
      id="batch-reason"
      label="Reason"
      required
      description="Required. Recorded with the batch in Temporal."
    >
      <Input id="batch-reason" aria-required="true" bind:value={reason} />
    </FormField>
  </div>
  <div class="field">
    <FormField
      id="batch-job"
      label="Job id"
      description="Names the batch in Temporal. Suggested from the operation and the reason."
    >
      <Input
        id="batch-job"
        variant="code"
        spellcheck={false}
        value={jobId}
        onValueChange={(next: string) => (jobOverride = next)}
      />
    </FormField>
  </div>
  {#if !fromExecutions}
    <div class="mode">
      <Text variant="h4" as="h3">How to read the query</Text>
      <ChoiceGrid
        variant="card"
        columns="responsive"
        minColumnWidth="max(18rem, 34%)"
        ariaLabel="Query mode"
        bind:value={mode}
      >
        <ChoiceGrid.Item
          value="freeze"
          description="Capture the exact Run IDs now, reading up to 10 pages of results. You review a list that cannot grow."
        >
          Freeze the list
        </ChoiceGrid.Item>
        <ChoiceGrid.Item
          value="live"
          description="Let Temporal evaluate the query while it processes. Runs that begin to match later are included."
        >
          Evaluate live
        </ChoiceGrid.Item>
      </ChoiceGrid>
    </div>
  {/if}

  {#if prepared === undefined}
    <div class="buttons">
      <Button
        variant="primary"
        label="Prepare plan"
        disabled={reasonMissing || signalMissing || queryMissing || preparing}
        onclick={() => void prepare(effectiveMode)}
      />
      <Button variant="secondary" label="Cancel" onclick={oncancel} />
    </div>
    {#if reasonMissing}
      <Text variant="caption" as="p">
        Temporal needs a reason to start a batch.
      </Text>
    {:else if signalMissing}
      <Text variant="caption" as="p">Name the signal the batch sends.</Text>
    {:else if queryMissing}
      <Text variant="caption" as="p">Choose the runs the batch acts on.</Text>
    {:else if preparing}
      <Text variant="caption" as="p" role="status">
        Preparing the plan. Nothing changes yet.
      </Text>
    {/if}
  {/if}
  {#if failure !== undefined}
    <div class="failure" data-prepare-failure={failure.kind}>
      <Callout
        variant="warning"
        title={failure.kind === 'too-large'
          ? 'The query matches more runs than a frozen list can hold'
          : failure.kind === 'none'
            ? 'The query selected no runs'
            : 'The plan could not be prepared'}
      >
        {#if failure.kind === 'too-large'}
          Freezing reads up to 10 pages of results and this query returns more.
          Nothing was prepared.
        {:else if failure.kind === 'none'}
          Nothing was prepared, so there is nothing to apply.
        {:else}
          <ErrorMessage message={failure.message} code={failure.code}>
            Nothing was prepared.
          </ErrorMessage>
        {/if}
        {#snippet action()}
          {#if failure?.kind === 'too-large' && !fromExecutions}
            <Button
              variant="secondary"
              size="sm"
              label="Review it live instead"
              onclick={() => void prepare('live')}
            />
          {/if}
        {/snippet}
      </Callout>
    </div>
  {/if}
</section>

{#if prepared !== undefined && driver !== undefined}
  {#key prepared.key}
    <PlanReview
      {driver}
      {describe}
      besideFrom={1100}
      destructive={operation === 'terminate'}
      {onclose}
      copy={{
        title: title(prepared.plan),
        resource: '',
        action: 'Start batch',
        operation: 'batch.start',
        effects: [
          info.effect,
          'Each run is handled on its own, so some can succeed while others fail.',
        ],
        observed: {
          label: 'Seen in Temporal',
          detail: 'Temporal lists the batch job and how far it has got',
        },
      }}
    >
      {#snippet extra(plan: OperationPlan | undefined)}
        {#if frozenRuns(plan).length > 0}
          {@const runs = frozenRuns(plan)}
          <Collapsible
            variant="flat"
            trigger={`Review the ${runs.length.toLocaleString('en-US')} runs`}
          >
            <div class="ids">
              <ul>
                {#each runs.slice(0, 5) as id (id)}<li>
                    <code>{id}</code>
                  </li>{/each}
              </ul>
              {#if runs.length > 5}
                <Text variant="caption" as="p">
                  and {runs.length - 5} more.
                  {#if executionsHref(prepared?.query ?? '')}<Link
                      underline="always"
                      href={executionsHref(prepared?.query ?? '') ?? ''}
                    >
                      Open them in Executions
                    </Link>{/if}
                </Text>
              {/if}
            </div>
          </Collapsible>
        {/if}
        <BatchReceipt {jobId} {namespace} writeKind="start" context="review" />
      {/snippet}
    </PlanReview>
  {/key}
{/if}

<style>
  .start {
    display: grid;
    gap: var(--cinder-space-4);
    justify-items: start;
    padding-block: var(--cinder-space-5);
    border-block: 1px solid var(--cinder-border-faint);
  }
  .field,
  .query,
  .mode {
    display: grid;
    gap: var(--cinder-space-3);
    inline-size: 100%;
    min-inline-size: 0;
  }
  /* The notice runs the form's width: a grid item that sizes to its content would wrap it to a column of letters. */
  .failure {
    inline-size: 100%;
    min-inline-size: 0;
  }
  /* The query's Add filter button and the link beside it each reach 44px with a touch region that
     takes no room. They share a row, so the form's spacing is the usual one; only when the link
     wraps under the button does the row ask a finger's step between them. */
  .query-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--cinder-space-4);
    row-gap: var(--cinder-space-3);
  }
  @media (pointer: coarse) {
    .query-actions {
      row-gap: var(--cinder-space-7);
    }
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
  }
  @media (pointer: coarse) {
    .buttons {
      row-gap: var(--cinder-space-5);
    }
  }
  .ids {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .ids ul {
    margin: 0;
    padding-inline-start: var(--cinder-space-5);
    display: grid;
    gap: var(--cinder-space-1);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

<script lang="ts">
  // One schedule: what it starts and when, the runs it started, and the actions that apply to it.
  // Trigger now, Pause and Resume send `schedule.patch` (from a reviewed plan on a host that
  // requires one), Backfill takes a window and an overlap policy and goes through a plan, and the
  // delete is reviewed. Creating and updating a schedule are not here: the design draws no form.
  import {
    Breadcrumbs,
    Button,
    Callout,
    DescriptionList,
    Link,
    Meter,
    PageHeader,
    Skeleton,
    Text,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import type { OperationError } from 'sempiternal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import {
    capabilityCopy,
    capabilityKind,
    type CapabilityKind,
  } from '../../../lib/capability.js';
  import { createCapabilityResource } from '../../../resources/capability-resource.svelte.js';
  import { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../../resources/read-operation.svelte.js';
  import {
    describedFacts,
    utcStamp,
    type ScheduleRun,
  } from '../lib/schedule-facts.js';
  import { operationErrorOf, readNextTimes } from '../lib/matching-times.js';
  import { newRequestId } from '../lib/request-id.js';
  import {
    backfillRequest,
    deleteRequest,
    patchRequest,
    type OverlapName,
    type PatchKind,
    type ReviewKind,
  } from '../lib/schedule-requests.js';
  import {
    deleteSchedule,
    describeSchedule,
    patchSchedule,
  } from '../operations.js';
  import BackfillForm from './backfill-form.svelte';
  import RecentRuns from './recent-runs.svelte';
  import ScheduleReview from './schedule-review.svelte';

  let { scheduleId }: { scheduleId: string } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);
  const target = $derived({ namespace: namespace ?? '', scheduleId });

  const detail = createReadOperation({
    operation: describeSchedule,
    transport,
    scope,
    readInput: () => ({ namespace: namespace ?? '', scheduleId }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => detail.activate());
  const refresh = () => detail.refresh().catch(() => undefined);

  const description = $derived(detail.result?.data);
  const facts = $derived(
    description === undefined ? undefined : describedFacts(description),
  );
  /** A schedule read again after a delete is gone: the page keeps what it showed and says so. */
  const gone = $derived(detail.refreshError?.code === 'NOT_FOUND');
  const loading = $derived(
    namespace !== undefined &&
      description === undefined &&
      detail.initialError === undefined,
  );

  // The next three times it would start, from `schedule.matching-times`. They are read again when
  // the schedule changes, which its conflict token says.
  let next = $state.raw<
    | { status: 'loading' }
    | { status: 'ready'; times: number[] }
    | { status: 'failed'; error: OperationError }
  >({ status: 'loading' });
  $effect(() => {
    if (description === undefined || namespace === undefined) return;
    void description.conflictToken;
    const controller = new AbortController();
    untrack(() => {
      readNextTimes({
        transport: transport(),
        namespace,
        scheduleId,
        from: Date.now(),
        count: 3,
        signal: controller.signal,
      })
        .then((times) => (next = { status: 'ready', times }))
        .catch((cause) => {
          if (!controller.signal.aborted)
            next = { status: 'failed', error: operationErrorOf(cause) };
        });
    });
    return () => controller.abort();
  });

  // What `connection.capabilities` reports for each action on this exact schedule, in the order
  // the calls are proposed. The id and window only propose the calls; each review makes its own.
  const proposedId = newRequestId();
  const proposedWindow = (() => {
    const end = Math.floor(Date.now() / 60_000) * 60_000;
    return { start: end - 3_600_000, end };
  })();
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () =>
      facts === undefined
        ? []
        : [
            patchRequest('trigger', target, proposedId),
            patchRequest(facts.paused ? 'resume' : 'pause', target, proposedId),
            backfillRequest(target, proposedId, proposedWindow, 'skip'),
            deleteRequest(target),
          ].map((request) => ({
            operation: request.operation,
            input: request.input,
          })),
  });
  $effect(() => capabilities.resource.activate());
  const checks = $derived(capabilities.resource.result?.data.checks);
  const kindAt = (index: number): CapabilityKind | undefined => {
    const entry = checks?.[index];
    return entry === undefined ? undefined : capabilityKind(entry);
  };
  const capabilityPending = $derived(
    namespace !== undefined &&
      facts !== undefined &&
      capabilities.resource.result === undefined &&
      capabilities.resource.initialError === undefined,
  );
  const blocked = (kind: CapabilityKind | undefined) =>
    kind !== undefined &&
    capabilityCopy[kind].blocks &&
    kind !== 'plan-required';
  const viaPlan = (kind: CapabilityKind | undefined) =>
    kind === 'plan-required';
  const kinds = $derived([0, 1, 2, 3].map(kindAt));
  /** Under `unsupported` the action group is not drawn, so a sentence saying it is not offered is true. */
  const offered = $derived(
    kinds.some((kind) => kind === undefined) ||
      kinds.some((kind) => kind !== 'unsupported'),
  );
  const actionNames = [
    'Trigger now',
    'Pause or Resume',
    'Backfill',
    'Review deletion',
  ];
  const heldReasons = $derived.by(() => {
    const byKind = new Map<CapabilityKind, string[]>();
    kinds.forEach((kind, index) => {
      if (!blocked(kind) || kind === undefined) return;
      byKind.set(kind, [...(byKind.get(kind) ?? []), actionNames[index] ?? '']);
    });
    return [...byKind].map(([kind, names]) => ({ kind, names }));
  });
  const operationOf = (kind: CapabilityKind) =>
    kinds.indexOf(kind) === 3 ? 'schedule.delete' : 'schedule.patch';
  /** Said only when it changes what the person can do: a server that does not advertise Schedules. */
  const serverSupport = $derived.by(() => {
    const support = checks?.[0]?.serverSupport;
    return support !== undefined && support.state !== 'advertised'
      ? support
      : undefined;
  });
  const planNote = $derived(viaPlan(kindAt(0)) || viaPlan(kindAt(1)));

  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: () => void refresh(),
  });
  $effect(() => () => commands.dispose());

  type Reviewing = { kind: ReviewKind; requestId: string };
  let reviewing = $state<Reviewing | undefined>();
  let backfillOpen = $state(false);
  let draft = $state.raw<
    | {
        start: number;
        end: number;
        overlap: OverlapName;
        overlapLabel: string;
        times: number[];
      }
    | undefined
  >();
  let tracked = $state.raw<
    { start: number; end: number; total: number; at: number } | undefined
  >();

  const open = (kind: PatchKind | 'delete') => {
    backfillOpen = false;
    draft = undefined;
    reviewing = { kind, requestId: newRequestId() };
  };

  type Note =
    { type: 'done'; text: string } | { type: 'failed'; error: OperationError };
  let note = $state.raw<Note | undefined>();
  let sending = $state<PatchKind | undefined>();
  // A command whose outcome is unknown may have run, and sending it again could run it twice, a
  // second workflow from a trigger most of all. Nothing is sent directly again until the page is
  // loaded again, after the schedule's recent runs have been checked.
  let unsettled = $state(false);
  const doneText: Record<PatchKind, string> = {
    trigger:
      'Triggered. Temporal lists the run under Recent runs once it starts.',
    pause: 'Paused. It starts nothing until it is resumed.',
    resume: 'Resumed. It starts on its calendar again.',
  };
  // Temporal lists a triggered run in the schedule's info a moment after it accepts the trigger, so
  // the one read that follows can still come back without it. The schedule is read again, for half
  // a minute at most, until its newest run is not the one it showed at the trigger.
  const newestRun = () => {
    const newest = facts?.runs[0];
    return newest === undefined
      ? ''
      : `${newest.workflowId}/${newest.runId}/${newest.at}`;
  };
  let triggered = $state.raw<{ at: number; newest: string } | undefined>();
  // Keyed to the trigger and to one boolean, never to the facts: `facts` is a new object on every
  // read, so an effect that read it would restart its interval on each refresh. The boolean changes
  // once, when the run is listed, and that stops the polling.
  const triggeredRunListed = $derived(
    triggered !== undefined && newestRun() !== triggered.newest,
  );
  $effect(() => {
    if (triggered === undefined || triggeredRunListed) return;
    const stopAt = triggered.at + 30_000;
    const timer = setInterval(() => {
      if (Date.now() > stopAt) clearInterval(timer);
      else void refresh();
    }, 2_000);
    return () => clearInterval(timer);
  });
  async function sendDirect(kind: PatchKind) {
    if (unsettled || sending !== undefined) return;
    sending = kind;
    note = undefined;
    const request = patchRequest(kind, target, newRequestId());
    try {
      await commands.run(
        patchSchedule,
        request.input as never,
        patchSchedule.reference(request.input as never, transport().context),
      );
      note = { type: 'done', text: doneText[kind] };
      if (kind === 'trigger')
        triggered = { at: Date.now(), newest: newestRun() };
      await refresh();
    } catch (cause) {
      const error = operationErrorOf(cause);
      if (error.code === 'UNKNOWN_OUTCOME') unsettled = true;
      note = { type: 'failed', error };
    } finally {
      sending = undefined;
    }
  }

  const listHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'schedules', {
          connectionId: host().scope.connectionId,
          namespace,
        }),
  );
  const executionsBase = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'executions', {
          connectionId: host().scope.connectionId,
          namespace,
        }),
  );
  const quoted = (value: string) =>
    `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const executionsHref = (query: string) =>
    executionsBase === undefined
      ? undefined
      : `${executionsBase}?query=${encodeURIComponent(query)}`;
  const allRunsHref = $derived(
    executionsHref(`TemporalScheduledById = ${quoted(scheduleId)}`),
  );
  const openRunsHref = $derived(
    executionsHref(
      `TemporalScheduledById = ${quoted(scheduleId)} AND ExecutionStatus = 'Running'`,
    ),
  );
  const queueHref = $derived(
    namespace === undefined || facts?.taskQueue === undefined
      ? undefined
      : resolveLink(host().links, 'task-queue', {
          connectionId: host().scope.connectionId,
          namespace,
          taskQueue: facts.taskQueue,
          taskType: 'workflow',
        }),
  );
  const runHref = (run: ScheduleRun) =>
    namespace === undefined || run.workflowId === '' || run.runId === ''
      ? undefined
      : resolveLink(host().links, 'run-now', {
          connectionId: host().scope.connectionId,
          namespace,
          workflowId: run.workflowId,
          runId: run.runId,
        });

  const nextTimes = $derived(next.status === 'ready' ? next.times : []);
  const stamps = $derived(nextTimes.map((time) => utcStamp(time)));
  /** Three times in one sentence, in one format: `A, then B and C`. */
  const nextSentence = $derived(
    stamps.length === 0
      ? undefined
      : stamps.length === 1
        ? stamps[0]
        : `${stamps[0]}, then ${stamps.slice(1).join(' and ')}`,
  );

  const backfillStarted = $derived(
    tracked === undefined || facts === undefined
      ? 0
      : Math.min(
          tracked.total,
          facts.runs.filter(
            (run) =>
              run.due !== undefined &&
              run.due >= (tracked?.start ?? 0) &&
              run.due <= (tracked?.end ?? 0),
          ).length,
        ),
  );
  // A backfill is read again while it is still starting runs, for ten minutes at most.
  $effect(() => {
    if (tracked === undefined || backfillStarted >= tracked.total) return;
    const stopAt = tracked.at + 600_000;
    const timer = setInterval(() => {
      if (Date.now() > stopAt) clearInterval(timer);
      else void refresh();
    }, 5_000);
    return () => clearInterval(timer);
  });

  function report(): string | undefined {
    if (gone) return 'Temporal no longer lists the schedule.';
    if (facts === undefined) return undefined;
    return facts.paused
      ? 'Temporal shows the schedule as Paused.'
      : 'Temporal shows the schedule as Active.';
  }

  function closeReview(applied: boolean) {
    const done = reviewing?.kind;
    reviewing = undefined;
    if (!applied) return;
    if (done === 'delete') {
      if (listHref !== undefined)
        host().navigate(
          `${listHref}?deleted=${encodeURIComponent(scheduleId)}`,
          { replace: true },
        );
    } else if (done === 'backfill' && draft !== undefined) {
      tracked = {
        start: draft.start,
        end: draft.end,
        total: draft.times.length,
        at: Date.now(),
      };
      backfillOpen = false;
      draft = undefined;
    }
  }

  const directDelete = $derived.by(() => {
    const kind = kindAt(3);
    if (kind !== 'available' && kind !== 'preview') return undefined;
    const request = deleteRequest(target);
    return {
      dispatch: 'direct' as const,
      run: () =>
        commands.run(
          deleteSchedule,
          request.input as never,
          deleteSchedule.reference(request.input as never, transport().context),
        ),
    };
  });
  const reviewRequest = $derived.by(() => {
    if (reviewing === undefined) return undefined;
    if (reviewing.kind === 'delete') return deleteRequest(target);
    if (reviewing.kind === 'backfill' && draft !== undefined)
      return backfillRequest(
        target,
        reviewing.requestId,
        { start: draft.start, end: draft.end },
        draft.overlap,
      );
    if (reviewing.kind === 'backfill') return undefined;
    return patchRequest(reviewing.kind, target, reviewing.requestId);
  });

  const items = $derived.by<DescriptionListItem[]>(() => {
    if (facts === undefined) return [];
    const list: DescriptionListItem[] = [];
    if (facts.workflowType !== undefined)
      list.push({
        term: 'Starts workflow',
        definition: { type: 'code', value: facts.workflowType },
      });
    if (facts.taskQueue !== undefined)
      list.push({
        term: 'On task queue',
        definition: { type: 'code', value: facts.taskQueue },
        ...(queueHref === undefined ? {} : { href: queueHref }),
      });
    list.push({ term: 'Overlap policy', definition: facts.overlap });
    if (facts.paused && nextSentence !== undefined)
      list.push({ term: 'Would run if resumed', definition: nextSentence });
    // A paused schedule's state line already says when it last changed.
    if (facts.changedAt !== undefined && !facts.paused)
      list.push({
        term: 'Last changed',
        definition: utcStamp(facts.changedAt),
      });
    if (allRunsHref !== undefined)
      list.push({
        term: 'All its runs',
        definition: 'Open in Executions',
        href: allRunsHref,
      });
    return list;
  });

  const whenDescription = $derived(
    facts === undefined ? undefined : `${facts.whenText}.`,
  );
</script>

{#snippet descriptionHold()}
  <span class="hold-text" aria-hidden="true">
    <span class="ghost">Daily at 02:00 UTC.</span>
    <span class="bar"><Skeleton width="12rem" height="0.75rem" /></span>
  </span>
{/snippet}

{#snippet identifier()}<code class="identifier">
    {scheduleId}
  </code>{/snippet}

<PageHeader
  headingLevel={1}
  title={identifier as Snippet}
  titleText={scheduleId}
  description={loading ? (descriptionHold as Snippet) : whenDescription}
>
  {#snippet breadcrumbs()}
    <Breadcrumbs
      items={[
        {
          label: 'Schedules',
          ...(listHref === undefined ? {} : { href: listHref }),
        },
        { label: scheduleId },
      ]}
    />
  {/snippet}
  {#snippet status()}
    {#if facts !== undefined && !gone}{#if !facts.paused && facts.failedStreak > 0}<StatusBadge
          word="Failing"
          tone="danger"
        />{:else}<StatusBadge word={facts.state} />{/if}
    {:else if loading}
      <!-- The badge is held in its own metrics, invisible, with a bar over it, so the title block
           is as tall while the read is out as it is once it answers. -->
      <span class="hold-text" aria-hidden="true">
        <span class="ghost"><StatusBadge word="Active" /></span>
        <span class="bar"><Skeleton width="3rem" height="0.75rem" /></span>
      </span>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if facts !== undefined && !gone && offered}
      {@const toggle = (facts.paused ? 'resume' : 'pause') as PatchKind}
      <div class="actions" role="group" aria-label={`Actions on ${scheduleId}`}>
        {#if viaPlan(kindAt(0))}
          <ReviewOpener
            label="Trigger now"
            activeLabel="Trigger under review"
            active={reviewing?.kind === 'trigger'}
            onclick={() => open('trigger')}
          />
        {:else}
          <Button
            variant="secondary"
            size="sm"
            label="Trigger now"
            disabled={blocked(kindAt(0)) ||
              capabilityPending ||
              unsettled ||
              sending !== undefined}
            onclick={() => void sendDirect('trigger')}
          />
        {/if}
        {#if viaPlan(kindAt(1))}
          <ReviewOpener
            label={facts.paused ? 'Resume' : 'Pause'}
            activeLabel={facts.paused
              ? 'Resume under review'
              : 'Pause under review'}
            active={reviewing?.kind === 'pause' || reviewing?.kind === 'resume'}
            onclick={() => open(toggle)}
          />
        {:else}
          <Button
            variant="secondary"
            size="sm"
            label={facts.paused ? 'Resume' : 'Pause'}
            disabled={blocked(kindAt(1)) ||
              capabilityPending ||
              unsettled ||
              sending !== undefined}
            onclick={() => void sendDirect(toggle)}
          />
        {/if}
        <ReviewOpener
          label="Backfill"
          activeLabel="Backfill under review"
          active={backfillOpen}
          disabled={blocked(kindAt(2))}
          onclick={() => {
            reviewing = undefined;
            draft = undefined;
            backfillOpen = true;
          }}
        />
        <ReviewOpener
          label="Review deletion"
          ariaLabel={`Review deletion of ${scheduleId}`}
          activeLabel="Deletion under review"
          active={reviewing?.kind === 'delete'}
          disabled={blocked(kindAt(3))}
          onclick={() => open('delete')}
        />
      </div>
    {:else if loading}
      <!-- Four bars the size of the buttons, so the title block does not grow when they arrive. -->
      <div class="actions" aria-hidden="true">
        <Skeleton height="1.5rem" width="5.2rem" />
        <Skeleton height="1.5rem" width="3rem" />
        <Skeleton height="1.5rem" width="3.6rem" />
        <Skeleton height="1.5rem" width="6.5rem" />
      </div>
    {/if}
  {/snippet}
</PageHeader>

{#snippet placeholder()}
  <!-- The gate lays out its loaded children a section step apart, and its loading region holds no
       gap of its own, so the placeholder keeps the step. -->
  <div class="holder">
    <div class="state hold"><Skeleton height="1.5rem" width="60%" /></div>
    <div class="detail">
      <div class="content">
        <div class="hold runs">
          <Skeleton height="1.5rem" width="8rem" />
          {#each [0, 1, 2, 3] as item (item)}
            <div class="hold-run">
              <Skeleton height="1rem" width="55%" />
              <Skeleton height="0.8rem" width="35%" />
            </div>
          {/each}
        </div>
      </div>
      <aside class="rail">
        <div class="hold rail-hold">
          {#each [0, 1, 2, 3, 4] as item (item)}
            <div class="hold-term">
              <Skeleton height="0.8rem" width="40%" />
              <Skeleton height="1.1rem" width="70%" />
            </div>
          {/each}
        </div>
      </aside>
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
    heading="This schedule"
    onretry={() => void detail.refresh().catch(() => undefined)}
  />
{:else}
  {#if note !== undefined}
    <div class="note" role="status" data-schedule-command={note.type}>
      {#if note.type === 'done'}
        <Text variant="caption" as="p">{note.text}</Text>
      {:else if note.error.code === 'UNKNOWN_OUTCOME'}
        <Callout
          variant="warning"
          title="The outcome of this request is not known"
        >
          The request was sent and the answer was lost, so this page cannot say
          whether it ran. Check the schedule's recent runs, then reload this
          page. Nothing is sent from here until then.
          <code class="error-code">{note.error.code}</code>
        </Callout>
      {:else}
        <Callout variant="warning" title="The request was not applied">
          <ErrorMessage message={note.error.message} code={note.error.code} />
        </Callout>
      {/if}
    </div>
  {/if}

  {#if gone}
    <div data-schedule-deleted>
      <Callout variant="neutral" title={`${scheduleId} was deleted`}>
        Temporal no longer lists it. Runs it already started keep going.
        {#if listHref}<Link href={listHref} underline="always">
            Back to schedules
          </Link>{/if}
      </Callout>
    </div>
  {/if}

  {#if facts !== undefined && reviewing !== undefined && reviewRequest !== undefined}
    <ScheduleReview
      kind={reviewing.kind}
      request={reviewRequest}
      {scheduleId}
      paused={facts.paused}
      overlap={facts.overlap}
      nextAt={facts.paused ? undefined : nextTimes[0]}
      openRuns={facts.openRuns}
      {openRunsHref}
      {...draft === undefined || reviewing.kind !== 'backfill'
        ? {}
        : {
            backfill: {
              start: draft.start,
              end: draft.end,
              overlap: draft.overlapLabel,
              times: draft.times,
            },
          }}
      direct={reviewing.kind === 'delete' ? directDelete : undefined}
      onclose={closeReview}
      onapplied={async () => {
        if (reviewing?.kind === 'trigger')
          triggered = { at: Date.now(), newest: newestRun() };
        await refresh();
      }}
      {report}
    />
  {/if}

  {#if !gone}
    <StateGate
      state={loading ? 'loading' : detail.initialError ? 'empty' : 'loaded'}
      noun={`schedule ${scheduleId}`}
      shape={{ kind: 'blocks', spaced: true, blocks: [] }}
      placeholder={placeholder as Snippet}
      empty={{
        title: 'No schedule by this name',
        description: 'Temporal does not list it.',
        kind: 'not-found',
        ...(listHref === undefined
          ? {}
          : {
              actions: [
                {
                  label: 'See all schedules',
                  href: listHref,
                  variant: 'secondary' as const,
                },
              ],
            }),
      }}
    >
      {#if facts !== undefined}
        {#if heldReasons.length > 0 || serverSupport !== undefined}
          <div class="reasons">
            {#each heldReasons as reason (reason.kind)}
              <CapabilityReason
                kind={reason.kind}
                operation={operationOf(reason.kind)}
                appliesTo={reason.names.length > 1 ? reason.names : undefined}
                {...serverSupport === undefined ? {} : { serverSupport }}
              />
            {/each}
            {#if heldReasons.length === 0 && serverSupport !== undefined}
              <CapabilityReason
                kind="available"
                operation="schedule.patch"
                {serverSupport}
              />
            {/if}
          </div>
        {/if}
        {#if planNote}
          <Text variant="caption" as="p" data-plan-note>
            This host runs Trigger now, Pause and Resume only from a reviewed
            plan, so each opens one.
          </Text>
        {/if}

        {#if backfillOpen}
          <BackfillForm
            {scheduleId}
            overlap={(facts.overlapName === 'unspecified'
              ? 'skip'
              : facts.overlapName) as OverlapName}
            prepared={reviewing?.kind === 'backfill'}
            onprepare={(value) => {
              draft = value;
              reviewing = { kind: 'backfill', requestId: newRequestId() };
            }}
            onedit={() => {
              reviewing = undefined;
              draft = undefined;
            }}
            oncancel={() => {
              backfillOpen = false;
              reviewing = undefined;
              draft = undefined;
            }}
          />
        {/if}

        <div class="state" data-schedule-state>
          {#if tracked !== undefined}
            <p class="line">
              <StatusBadge
                word={backfillStarted >= tracked.total
                  ? 'Backfill started'
                  : 'Backfill running'}
                tone="accent"
              />
              <span>
                {backfillStarted} of {tracked.total} backfill runs have started. Temporal
                lists each as it starts.
              </span>
            </p>
            <Meter
              value={tracked.total === 0
                ? 0
                : (backfillStarted / tracked.total) * 100}
              ariaLabel={`Backfill runs started on ${scheduleId}`}
            />
          {/if}
          {#if facts.paused}
            <p class="line">
              Starts nothing until it is resumed.{#if facts.changedAt !== undefined}{' '}Last
                changed {utcStamp(facts.changedAt)}.{/if}
            </p>
          {:else}
            {#if facts.failedStreak > 0}
              <p class="line">
                <span>
                  Its last {facts.failedStreak}
                  {facts.failedStreak === 1 ? 'run' : 'runs'} failed. It keeps starting
                  on time; the workflow it starts is what fails.
                </span>
              </p>
            {/if}
            <p class="line" data-next-run>
              {#if next.status === 'loading'}
                <Skeleton height="1.5rem" width="60%" />
              {:else if next.status === 'failed'}
                <ErrorMessage
                  message={next.error.message}
                  code={next.error.code}
                >
                  The next run could not be read.
                </ErrorMessage>
              {:else if nextSentence === undefined}
                <span>No run is due in the next 400 days.</span>
              {:else}
                <span>Next run <strong>{nextSentence}</strong>.</span>
              {/if}
            </p>
          {/if}
        </div>

        <div class="detail">
          <div class="content">
            <section class="recent" aria-labelledby="recent-title">
              <Text variant="h4" as="h2" id="recent-title">Recent runs</Text>
              {#if facts.runs.length > 0}
                <RecentRuns runs={facts.runs} hrefOf={runHref} />
              {:else}
                <Text variant="caption" as="p">
                  It has not started a run yet.
                </Text>
              {/if}
            </section>
          </div>
          <aside class="rail" aria-label="Schedule details">
            <DescriptionList stack {items} />
          </aside>
        </div>
      {/if}
    </StateGate>
  {/if}
{/if}

<style>
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: inherit;
    overflow-wrap: anywhere;
  }
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
  .reasons {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  @media (pointer: coarse) {
    .actions {
      row-gap: var(--cinder-space-5);
    }
  }
  .state {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .line {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
    font-size: var(--cinder-text-lg);
  }
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 18rem);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .content {
    display: grid;
    gap: var(--cinder-space-6);
    min-inline-size: 0;
  }
  .rail {
    min-inline-size: 0;
  }
  .recent {
    display: grid;
    gap: var(--cinder-space-3);
  }
  @media (max-width: 699px) {
    .state.hold {
      min-block-size: 48px;
    }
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
  .hold {
    display: grid;
    gap: var(--cinder-space-3);
    align-content: start;
    min-inline-size: 0;
  }
  .runs {
    min-block-size: 222px;
    gap: var(--cinder-space-2);
  }
  .hold-run {
    display: grid;
    gap: var(--cinder-space-1);
    min-block-size: 44px;
    align-content: center;
  }
  .rail-hold {
    gap: var(--cinder-space-4);
    min-block-size: 292px;
  }
  .hold-term {
    display: grid;
    gap: var(--cinder-space-1);
  }
  @media (max-width: 1100px) {
    .detail {
      grid-template-columns: minmax(0, 1fr);
      row-gap: var(--cinder-space-6);
    }
  }
</style>

<script lang="ts">
  // connection.status: one timestamped snapshot of a namespace, up to four Task Queues and up to
  // eight exact Runs. Each child is its own read, so each carries its own time or its own error,
  // and one failing child never blanks the page. The browser repeats the snapshot; it does not
  // stream. A host with no doctor handler says it needs host configuration, which is not a failure.
  import {
    Badge,
    Button,
    Callout,
    Checkbox,
    CheckboxGroup,
    Input,
    PageHeader,
    Section,
    Skeleton,
    Spotlight,
    Text,
  } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    projectStatusOperation,
    TemporalOperationError,
    type ProjectStatus,
  } from 'sempiternal-web';
  import ErrorMessage from '../../components/error-message.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import Footnote from '../../components/footnote.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { localTime } from '../../lib/time.js';
  import { taskTypeWord } from '../task-queue/lib/queue-facts.js';
  import {
    checkLabels,
    checkWord,
    connectionVerdict,
    closedText,
    codeSentence,
    codeSentenceMany,
    defaultQueues,
    defaultRuns,
    headline,
    maxStatusQueues,
    foundSegments,
    maxStatusRuns,
    queueFindings,
    sharedFailureCode,
    snapshotLabel,
    snapshotTone,
    statusWord,
    tally,
  } from './lib/status-model.js';
  import {
    createQueueChoices,
    createRunChoices,
  } from './resources/status-choices.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace ?? '');
  const connectionId = $derived(host().scope.connectionId);

  const queueReads = createQueueChoices({ transport, scope });
  const runReads = createRunChoices({ transport, scope });
  $effect(() => queueReads.activate());
  $effect(() => runReads.activate());

  const choicesSettled = $derived(
    (queueReads.result !== undefined ||
      queueReads.initialError !== undefined) &&
      (runReads.result !== undefined || runReads.initialError !== undefined),
  );

  // The queues the namespace's workers report, and the ones the operator typed in: a queue with a
  // backlog and no worker is in the registry nowhere, so it can only be named. One in both lists
  // is one choice.
  let addedQueues = $state<string[]>([]);
  let queueDraft = $state('');
  let queueDraftError = $state<string>();
  const queueNames = $derived([
    ...new Set([
      ...(queueReads.result?.data.entries ?? [])
        .map((entry) => entry.taskQueue)
        .filter((name) => name !== ''),
      ...addedQueues,
    ]),
  ]);
  const offeredRuns = $derived(
    (runReads.result?.data.entries ?? []).map((entry) => ({
      runId: entry.execution.runId,
      workflowId: entry.execution.workflowId,
      status: entry.status,
    })),
  );

  let queueChoice = $state<Record<string, boolean>>({});
  let runChoice = $state<Record<string, boolean>>({});
  const queues = $derived(queueNames.filter((name) => queueChoice[name]));
  const runs = $derived(offeredRuns.filter((item) => runChoice[item.runId]));
  const selectionKey = $derived(
    `${queues.join()}|${runs.map((item) => item.runId).join()}`,
  );

  function addQueue() {
    const name = queueDraft.trim();
    if (name === '') {
      queueDraftError = 'Enter the name of a Task Queue.';
      return;
    }
    if (!queueChoice[name] && queueFull) {
      queueDraftError = `${limitReached} Clear one to add ${name}.`;
      return;
    }
    if (!queueNames.includes(name)) addedQueues = [...addedQueues, name];
    queueChoice[name] = true;
    queueDraft = '';
    queueDraftError = undefined;
  }

  let snapshot = $state.raw<ProjectStatus>();
  let snapshotNumber = $state(0);
  let sampled = $state('');
  let taking = $state(false);
  let failure = $state<{ code: string; message: string }>();

  async function take() {
    taking = true;
    failure = undefined;
    const taken = selectionKey;
    try {
      snapshot = await transport().execute(projectStatusOperation, {
        namespace,
        queues: queues.map((taskQueue) => ({
          kind: 'task-queue' as const,
          connectionId,
          namespace,
          taskQueue,
        })),
        executions: runs.map((item) => ({
          kind: 'workflow-execution' as const,
          connectionId,
          namespace,
          workflowId: item.workflowId,
          runId: item.runId,
        })),
      });
      snapshotNumber += 1;
      sampled = taken;
    } catch (error) {
      failure =
        error instanceof TemporalOperationError
          ? { code: error.detail.code, message: error.detail.message }
          : { code: 'INTERNAL', message: 'The snapshot could not be taken.' };
    } finally {
      taking = false;
    }
  }

  // The first snapshot is taken once both choice lists have answered or failed, with the first few
  // of each selected. A different namespace starts over.
  let started = $state('');
  $effect(() => {
    const settled = (read: { result?: unknown; initialError?: unknown }) =>
      read.result !== undefined || read.initialError !== undefined;
    if (!settled(queueReads) || !settled(runReads)) return;
    const mark = `${connectionId}|${namespace}`;
    if (started === mark) return;
    started = mark;
    queueChoice = Object.fromEntries(
      queueNames.slice(0, defaultQueues).map((name) => [name, true]),
    );
    runChoice = Object.fromEntries(
      offeredRuns.slice(0, defaultRuns).map((item) => [item.runId, true]),
    );
    void take();
  });
  $effect(() => {
    // Leaving a namespace drops its snapshot and its picks.
    const mark = `${connectionId}|${namespace}`;
    if (started !== '' && started !== mark) {
      snapshot = undefined;
      snapshotNumber = 0;
      queueChoice = {};
      runChoice = {};
      addedQueues = [];
      queueDraft = '';
      queueDraftError = undefined;
    }
  });

  const stale = $derived(snapshot !== undefined && sampled !== selectionKey);
  const queueFull = $derived(queues.length >= maxStatusQueues);
  const runFull = $derived(runs.length >= maxStatusRuns);

  const children = $derived(
    snapshot === undefined
      ? []
      : [
          snapshot.connection,
          ...snapshot.queues.map((item) => item.observation),
          ...snapshot.executions.map((item) => item.observation),
        ],
  );
  const counts = $derived(tally(children));
  const failingCheck = $derived(
    snapshot?.connection.state === 'observed' && !snapshot.connection.data.ok,
  );
  const tone = $derived(snapshotTone(counts, failingCheck));

  const clock = (milliseconds: number) => localTime(milliseconds, true);

  const checkRows = $derived(
    snapshot?.connection.state === 'observed'
      ? Object.entries(snapshot.connection.data.checks).map(([key, check]) => ({
          id: key,
          check: checkLabels[key] ?? key,
          status: check.status,
          message: check.message,
        }))
      : [],
  );
  const queueRows = $derived(
    (snapshot?.queues ?? []).map((item) => {
      const found =
        item.observation.state === 'observed'
          ? queueFindings(item.observation.data)
          : undefined;
      return {
        id: item.queue.taskQueue,
        queue: item.queue.taskQueue,
        queueHref:
          resolveLink(host().links, 'task-queue', {
            connectionId,
            namespace,
            taskQueue: item.queue.taskQueue,
            taskType: 'workflow',
          }) ?? '',
        observed: item.observation.state === 'observed',
        code:
          item.observation.state === 'observed'
            ? ''
            : item.observation.state === 'unavailable'
              ? (item.observation.code ?? 'UNKNOWN')
              : 'HOST_CONFIGURATION',
        unavailableCode:
          item.observation.state === 'unavailable'
            ? item.observation.code
            : undefined,
        found,
      };
    }),
  );
  const runRows = $derived(
    (snapshot?.executions ?? []).map((item) => ({
      id: item.execution.runId,
      run: item.execution.workflowId,
      runHref:
        resolveLink(host().links, 'run-now', {
          connectionId,
          namespace,
          workflowId: item.execution.workflowId,
          runId: item.execution.runId,
        }) ?? '',
      observed: item.observation.state === 'observed',
      status:
        item.observation.state === 'observed'
          ? statusWord(item.observation.data.status)
          : '',
      workflowType:
        item.observation.state === 'observed'
          ? item.observation.data.workflowType
          : undefined,
      closed:
        item.observation.state === 'observed'
          ? closedText(item.observation.data.closeTime)
          : undefined,
      unavailableCode:
        item.observation.state === 'unavailable'
          ? item.observation.code
          : undefined,
    })),
  );

  // A table whose every row failed the same way says so once, above it, instead of on each row.
  const sharedQueueFailure = $derived(sharedFailureCode(queueRows));
  const sharedRunFailure = $derived(
    sharedFailureCode(
      runRows.map((row) => ({
        observed: row.observed,
        code: row.unavailableCode ?? 'UNKNOWN',
      })),
    ),
  );

  // The sections hold their place while the first snapshot is taken, and the picks wait for it, so
  // nothing already drawn moves when it arrives. A refresh keeps the snapshot it replaces.
  const firstSnapshotPending = $derived(
    snapshot === undefined && failure === undefined,
  );
  const picksState = $derived(
    choicesSettled && !firstSnapshotPending
      ? ('loaded' as const)
      : ('loading' as const),
  );
  const queuesShown = $derived(
    choicesSettled ? Math.max(1, queues.length) : defaultQueues,
  );
  const runsShown = $derived(
    choicesSettled ? Math.max(1, runs.length) : defaultRuns,
  );
  // The count of picks means something only when there is something to pick; with nothing offered
  // the section says why once, from the same state as the picks below it.
  // The empty case is explained here and nowhere else: the picks below leave out a group with
  // nothing to pick, so the instruction to start a worker or a Workflow lives in this one line.
  const queuesDescription = (count: number, offered: number) =>
    offered === 0
      ? 'No worker is polling a Task Queue in this namespace, so none is listed. Enter the name of a Task Queue below to read it, or start a worker on one, then take a new snapshot to list it here.'
      : `${count} of up to ${maxStatusQueues} selected.`;
  const runsDescription = (count: number, offered: number) =>
    offered === 0
      ? 'This namespace has no recent Runs, so there is none to read. Start a Workflow, then take a new snapshot to list its Run here.'
      : `${count} of up to ${maxStatusRuns} selected. Each is read as one exact Run.`;
  // One short line, so that the verdict that replaces it, kept to one line at a phone's width when
  // every check that ran passed, does not move the sections below.
  const loadingConnectionDescription = "Doctor's five read-only checks.";
  const connectionDescription = $derived.by(() => {
    const connection = snapshot?.connection;
    // Without checks there is no verdict to give, and the callout below says why.
    if (connection?.state !== 'observed') return loadingConnectionDescription;
    return connectionVerdict(
      checkRows.map((row) => ({ label: row.check, status: row.status })),
      connection.data.ok,
    );
  });
  // The picks hold the room the lists offered, once they have answered; before that, the room the
  // limits allow.
  const queuePlaceholderRows = $derived(
    choicesSettled ? queueNames.length : maxStatusQueues,
  );
  const runPlaceholderRows = $derived(
    choicesSettled ? offeredRuns.length : maxStatusRuns,
  );

  // The Runs section above says how many are selected out of how many it allows, so the picker
  // never repeats the limit; it speaks only when the limit is reached.
  const limitReached = 'That is the limit; clear one to pick another.';
  // Runs the picker offers share one status in the usual case, and the Runs table above already
  // says the status of each one selected, so the picker shows a status on a row only where the
  // offered Runs differ.
  const sharedRunStatus = $derived(
    offeredRuns.length > 0 &&
      offeredRuns.every((item) => item.status === offeredRuns[0]?.status)
      ? statusWord(offeredRuns[0]?.status ?? '').toLowerCase()
      : undefined,
  );
  const runPickHelper = $derived(runFull ? limitReached : undefined);
</script>

{#snippet description()}
  Namespace <code class="identifier">{namespace}</code>. One snapshot of the
  connection, the Task Queues you pick and the exact Runs you pick.
{/snippet}

{#snippet found(text: string)}
  {#each foundSegments(text, namespace) as part, index (index)}{#if part.identifier}<code
        class="identifier"
      >
        {part.text}
      </code>{:else}{part.text}{/if}{/each}
{/snippet}

<!-- The picks while the snapshot is taken: the two real group headings over rows as tall as a
     choice, as many as the lists offered, so What to sample and the button below it do not move. -->
{#snippet placeholder()}
  <div class="picks">
    {#each [{ label: 'Task Queues', count: queuePlaceholderRows }, { label: 'Exact Runs', count: runPlaceholderRows }] as group (group.label)}
      <CheckboxGroup label={group.label}>
        {#each { length: group.count } as _, row (row)}
          <span class="pick-placeholder">
            <Skeleton height="1rem" width={row % 2 === 0 ? '70%' : '50%'} />
          </span>
        {/each}
      </CheckboxGroup>
    {/each}
  </div>
{/snippet}

<PageHeader
  headingLevel={1}
  title="Project status"
  description={description as Snippet}
/>

<Callout variant="neutral" title="The browser takes repeated snapshots">
  This page takes a new snapshot each time you ask for one and does not watch in
  between. <code>temporal connection status --watch</code> streams versioned NDJSON
  samples instead; that stream is the CLI's, and this page does not have it.
</Callout>

{#if failure}
  <Callout variant="warning" title="The snapshot could not be taken">
    <ErrorMessage message={failure.message} code={failure.code} />
    Take a new snapshot below to try again.
  </Callout>
{/if}

{#if snapshot === undefined}
  {#if failure === undefined}
    <StateGate
      state="loading"
      noun="the first snapshot"
      shape={{
        kind: 'blocks',
        blocks: [{ height: [89, 107], lines: 3, as: 'headline' }],
      }}
    />
  {/if}
{:else}
  <div class="focal">
    <Spotlight
      value={headline(counts.answered, counts.total)}
      status={tone}
      statusLabel={snapshotLabel(snapshotNumber, counts, failingCheck)}
    />
    <Footnote>
      Started {clock(snapshot.startedAt)}, finished {clock(
        snapshot.completedAt,
      )},
      {snapshot.completedAt - snapshot.startedAt} ms later. Every read below happened
      in that time.
      {#if stale}<strong class="stale">
          The selection has changed since this snapshot. Take a new snapshot to
          include it.
        </strong>{/if}
    </Footnote>
  </div>
{/if}

<!-- Every section, the picks included, sits one section step from what is above it and from the
     next (the kit's `page-layout` rule), so the rhythm is the same whether a table, a caption or a
     placeholder comes before. -->
<div class="sections page-layout">
  {#if snapshot === undefined}
    {#if failure === undefined}
      <Section
        title="Connection"
        level={2}
        description={loadingConnectionDescription}
      >
        <StateGate
          state="loading"
          noun="the connection checks"
          shape={{
            kind: 'table',
            labels: ['Check', 'Result', 'What it found'],
            rows: 5,
            row: [36.5, 96.7],
          }}
        />
      </Section>
      <Section
        title="Task Queues"
        level={2}
        description={queuesDescription(
          queuesShown,
          choicesSettled ? queueNames.length : maxStatusQueues,
        )}
      >
        <StateGate
          state="loading"
          noun="the Task Queues"
          shape={{
            kind: 'table',
            labels: ['Task Queue', 'What it found'],
            rows: queuesShown,
            row: [36.6, 128.7],
          }}
        />
      </Section>
      <Section
        title="Runs"
        level={2}
        description={runsDescription(
          runsShown,
          choicesSettled ? offeredRuns.length : maxStatusRuns,
        )}
      >
        <StateGate
          state="loading"
          noun="the Runs"
          shape={{
            kind: 'table',
            labels: ['Workflow ID', 'What it found'],
            rows: runsShown,
            row: [36.5, 89.75],
          }}
        />
      </Section>
    {/if}
  {:else}
    {@const connection = snapshot.connection}
    <Section title="Connection" level={2} description={connectionDescription}>
      {#if connection.state === 'host-configuration-required'}
        <Callout
          variant="neutral"
          title="Connection diagnostics need host configuration"
        >
          The gateway behind this page has no doctor handler. This is not a
          failed check.
        </Callout>
      {:else if connection.state !== 'observed'}
        <Callout
          variant="warning"
          title="Connection diagnostics did not answer"
        >
          <ErrorMessage
            message={codeSentence(connection.code)}
            code={connection.code ?? 'UNKNOWN'}
          >
            The Task Queues and Runs below were read separately.
          </ErrorMessage>
        </Callout>
      {:else if connection.state === 'observed'}
        <FitTable
          caption="Connection checks"
          columns={[
            {
              key: 'check',
              label: 'Check',
              rowHeader: true,
              sizing: 'content',
            },
            {
              key: 'status',
              label: 'Result',
              custom: true,
              sizing: 'content',
            },
            {
              key: 'message',
              label: 'What it found',
              custom: true,
              sizing: 'fill',
            },
          ]}
          rows={checkRows}
        >
          {#snippet cell({ key, value })}
            {#if key === 'status'}
              <StatusBadge
                word={checkWord(value as 'pass' | 'fail' | 'skip')}
                tone={value === 'pass'
                  ? 'success'
                  : value === 'fail'
                    ? 'danger'
                    : 'neutral'}
              />
            {:else}
              <span class="wrap">{@render found(String(value))}</span>
            {/if}
          {/snippet}
        </FitTable>
      {/if}
    </Section>

    <Section
      title="Task Queues"
      level={2}
      description={queuesDescription(queues.length, queueNames.length)}
      class={queueRows.length === 0 && queueNames.length === 0
        ? 'description-only'
        : undefined}
    >
      {#if queueRows.length === 0}
        {#if queueNames.length > 0}
          <Text>
            No Task Queue is selected. Pick one below to see it in the next
            snapshot.
          </Text>
        {/if}
      {:else}
        <div class="together">
          {#if sharedQueueFailure !== undefined}
            <Callout variant="warning" title="None of the Task Queues answered">
              <ErrorMessage
                message={sharedQueueFailure === 'HOST_CONFIGURATION'
                  ? 'The host needs configuration to read them'
                  : codeSentenceMany(sharedQueueFailure)}
                code={sharedQueueFailure}
              />
            </Callout>
          {/if}
          <FitTable
            caption="Task Queues in this snapshot"
            columns={[
              {
                key: 'queue',
                label: 'Task Queue',
                rowHeader: true,
                monospace: true,
                sizing: 'content',
              },
              ...(sharedQueueFailure === undefined
                ? [
                    {
                      key: 'found',
                      label: 'What it found',
                      custom: true,
                      sizing: 'fill' as const,
                    },
                  ]
                : []),
            ]}
            rows={queueRows}
          >
            {#snippet cell({ row })}
              {#if row.code !== ''}
                <span class="wrap">
                  <StatusBadge word="Unavailable" tone="danger" />
                  <ErrorMessage
                    message={row.code === 'HOST_CONFIGURATION'
                      ? 'The host needs configuration to read it'
                      : codeSentence(row.unavailableCode as string | undefined)}
                    code={String(row.code)}
                  />
                </span>
              {:else}
                {@const findings = row.found as ReturnType<
                  typeof queueFindings
                >}
                <span class="wrap">
                  {@render found(findings.summary)}
                  <!-- Each task type counts its own pollers and backlog, so a number never has to
                       be guessed to be Workflow's or Activity's, and a zero is not a missing count. -->
                  {#each findings.counts as count, index (index)}
                    <span class="counts" data-task-type={count.taskType}>
                      {#if count.taskType !== undefined}
                        <Text variant="caption" as="span">
                          {taskTypeWord[count.taskType]}
                        </Text>
                      {/if}
                      {#if count.pollers !== undefined}
                        <Badge
                          size="sm"
                          variant={count.pollers === 0 ? 'warning' : 'neutral'}
                        >
                          {count.pollers}
                          {count.pollers === 1 ? 'poller' : 'pollers'}
                        </Badge>
                      {:else}
                        <Text variant="caption" as="span">
                          Pollers not reported
                        </Text>
                      {/if}
                      {#if count.backlog !== undefined}
                        <Text variant="caption" as="span">
                          {count.backlog}
                        </Text>
                      {:else}
                        <Text variant="caption" as="span">
                          Backlog not reported
                        </Text>
                      {/if}
                    </span>
                  {/each}
                </span>
              {/if}
            {/snippet}
          </FitTable>
        </div>
      {/if}
    </Section>

    <Section
      title="Runs"
      level={2}
      description={runsDescription(runs.length, offeredRuns.length)}
      class={runRows.length === 0 && offeredRuns.length === 0
        ? 'description-only'
        : undefined}
    >
      {#if runRows.length === 0}
        {#if offeredRuns.length > 0}
          <Text>
            No Run is selected. Pick exact Runs below to see each one's status
            in the next snapshot.
          </Text>
        {/if}
      {:else}
        <div class="together">
          {#if sharedRunFailure !== undefined}
            <Callout variant="warning" title="None of the Runs answered">
              <ErrorMessage
                message={codeSentenceMany(sharedRunFailure)}
                code={sharedRunFailure}
              />
            </Callout>
          {/if}
          <FitTable
            caption="Exact Runs in this snapshot"
            columns={[
              {
                key: 'run',
                label: 'Workflow ID',
                rowHeader: true,
                monospace: true,
                sizing: 'content',
              },
              ...(sharedRunFailure === undefined
                ? [
                    {
                      key: 'status',
                      label: 'What it found',
                      custom: true,
                      sizing: 'fill' as const,
                    },
                  ]
                : []),
            ]}
            rows={runRows}
          >
            {#snippet cell({ row, value })}
              {#if !row.observed}
                <span class="wrap">
                  <StatusBadge word="Unavailable" tone="danger" />
                  <ErrorMessage
                    message={codeSentence(
                      row.unavailableCode as string | undefined,
                    )}
                    code={String(row.unavailableCode ?? 'UNKNOWN')}
                  />
                </span>
              {:else}
                <span class="wrap">
                  <StatusBadge word={String(value)} />
                  {#if row.workflowType !== undefined}<code>
                      {String(row.workflowType)}
                    </code>{#if row.closed !== undefined},{/if}{/if}
                  {#if row.closed !== undefined}
                    <span class="closed">
                      {String(row.closed)}
                    </span>
                  {/if}
                </span>
              {/if}
            {/snippet}
          </FitTable>
        </div>
      {/if}
    </Section>
  {/if}

  {#snippet takeSnapshot()}
    <!-- The one action that uses the picks, straight after them. -->
    <div class="take">
      <Button
        variant="primary"
        label="Take a new snapshot"
        disabled={taking}
        onclick={() => void take()}
      />
    </div>
  {/snippet}

  <Section
    title="What to sample"
    level={2}
    description="Picks apply to the next snapshot. The Task Queues offered are the ones the namespace's workers report and any you add by name."
  >
    <StateGate
      state={picksState}
      noun="what to sample"
      placeholder={placeholder as Snippet}
    >
      <div class="picks">
        <!-- A group with nothing to pick is not drawn: the section above says why once. -->
        {#if queueNames.length > 0}
          <CheckboxGroup
            label="Task Queues"
            description={queueFull ? limitReached : undefined}
          >
            {#each queueNames as name (name)}
              <Checkbox
                id={`pick-queue-${name}`}
                label={name}
                bind:checked={
                  () => !!queueChoice[name],
                  (value) => (queueChoice[name] = value)
                }
                disabled={queueFull && !queueChoice[name]}
              />
            {/each}
          </CheckboxGroup>
        {/if}
        <form
          class="add-queue"
          onsubmit={(event) => {
            event.preventDefault();
            addQueue();
          }}
        >
          <Input
            id="add-queue-name"
            label="Add a Task Queue by name"
            description="For a Task Queue with a backlog and no worker."
            error={queueDraftError}
            bind:value={queueDraft}
            oninput={() => (queueDraftError = undefined)}
            autocomplete="off"
            spellcheck={false}
          />
          <Button variant="secondary" type="submit" label="Add Task Queue" />
        </form>
        {#if offeredRuns.length > 0}
          <CheckboxGroup label="Exact Runs" description={runPickHelper}>
            {#each offeredRuns as item (item.runId)}
              <Checkbox
                id={`pick-run-${item.runId}`}
                label={item.workflowId}
                description={sharedRunStatus === undefined
                  ? statusWord(item.status)
                  : undefined}
                bind:checked={
                  () => !!runChoice[item.runId],
                  (value) => (runChoice[item.runId] = value)
                }
                disabled={runFull && !runChoice[item.runId]}
              />
            {/each}
          </CheckboxGroup>
        {/if}
      </div>
    </StateGate>
    {#if queueReads.initialError}
      <Footnote>
        <ErrorMessage
          message="Task Queue choices could not be read, so none are offered"
          code={queueReads.initialError.code}
        />
      </Footnote>
    {/if}
    {#if runReads.initialError}
      <Footnote>
        <ErrorMessage
          message="Run choices could not be read, so none are offered"
          code={runReads.initialError.code}
        />
      </Footnote>
    {/if}
    {@render takeSnapshot()}
  </Section>
</div>

<style>
  .focal {
    display: grid;
  }
  .together {
    display: grid;
    gap: var(--cinder-space-4);
  }
  /* A placeholder row is as tall as a checkbox row, so the group holds the height it will have. */
  .pick-placeholder {
    display: flex;
    align-items: center;
    block-size: 19.93px;
  }
  /* The two groups choose what the next snapshot reads and the button below takes it, so they read
     as one block: stacked on one left edge, a sub-block step apart, with the button a step under
     the last of them. */
  .picks {
    display: grid;
    gap: var(--cinder-space-5);
  }
  /* Queue names and workflow IDs are identifiers; Cinder takes a checkbox label as a string. Only
     the label is set in monospace, so a status beside it stays in the page's own face. */
  .picks :global(label[for^='pick-']) {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
  }
  .take {
    margin-block-start: var(--cinder-space-4);
  }
  /* The button's ring is a box shadow that Cinder fades in over its fast duration, and from a
     transparent one: for that time the focused button paints nothing, which is all a reader or a
     capture sees when the button is read as focus lands. Keyboard focus lands on this button with
     no transition, so the indicator is there when the button is. */
  .take :global(button:focus-visible) {
    transition: none;
  }
  /* A queue's pollers and backlog for one task type stay together, and wrap at a phone's width. */
  .counts {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: var(--cinder-space-2);
  }
  .add-queue {
    display: grid;
    gap: var(--cinder-space-3);
    justify-items: start;
  }
  /* A section that is only a title and a description ends where its description ends: Cinder gives
     a header a step under it for the content that follows, and here nothing follows. A page style,
     not an application override: the budget is full. */
  :global(.cinder-section.description-only > .cinder-section__header) {
    margin-block-end: 0;
  }
  .wrap {
    overflow-wrap: anywhere;
  }
  /* A close time is one unit, so its AM or PM never wraps alone. */
  .closed {
    white-space: nowrap;
  }
  .stale {
    font-weight: 600;
  }
  /* An identifier in a line of text never makes that line taller than its neighbours. */
  code {
    font-family: var(--cinder-font-mono);
    line-height: 1;
  }
</style>

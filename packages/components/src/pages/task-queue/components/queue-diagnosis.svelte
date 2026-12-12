<script lang="ts">
  // `task-queue.diagnose`: bounded observations of one queue, explained as findings that each cite
  // a sample and an evidence section. It is a read, and nothing here proves why a backlog exists.
  // A value Temporal did not report is never drawn as zero. The gateway reads every row in one
  // request, so there is one wait, not one for each sample.
  import {
    Badge,
    Button,
    Callout,
    Collapsible,
    InlineLoading,
    Link,
    NumberInput,
    Section,
    Segment,
    SegmentedControl,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { TemporalOperationError } from 'sempiternal-web';
  import type { OperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import {
    preciseMilliseconds,
    workerState,
  } from '../../../lib/worker-facts.js';
  import {
    defaultInterval,
    deniedCode,
    diagnosisRequest,
    diagnosisTimeout,
    evidenceText,
    findingTitle,
    findingTone,
    firstUnavailable,
    hasUnavailable,
    intervalProblem,
    observationRows,
    orderedFindings,
    reasonText,
    rowDescription,
    sameStatistics,
    observationColumns,
    versionRows,
    type Sampling,
    type Selection,
  } from '../lib/diagnosis.js';
  import {
    clock,
    taskTypeWord,
    type QueueTaskType,
  } from '../lib/queue-facts.js';
  import { percent } from '../lib/telemetry.js';
  import { diagnoseQueue, type QueueDiagnosis } from '../operations.js';
  import TelemetryResult from './telemetry-result.svelte';
  import { outcomeOf } from '../lib/telemetry.js';

  let {
    taskQueue,
    pageTaskType,
  }: {
    taskQueue: string;
    /** The task type the page is about. The diagnosis reads that queue unless the person chooses another. */
    pageTaskType: QueueTaskType;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace ?? '');

  // The selector starts on the page's own task type; "Workflow and Activity" is offered after the single types.
  let chosen = $state<Selection | undefined>();
  const selection = $derived<Selection>(chosen ?? pageTaskType);
  let sampling = $state<Sampling>('snapshot');
  let interval = $state<number | null>(defaultInterval);
  let phase = $state<'idle' | 'reading'>('idle');
  let report = $state.raw<QueueDiagnosis | undefined>();
  let failure = $state.raw<OperationError | undefined>();
  let reading = $state.raw<
    { interval: number; sampling: Sampling; selection: Selection } | undefined
  >();
  let controller: AbortController | undefined;
  $effect(() => () => controller?.abort());

  const problem = $derived(intervalProblem(sampling, interval));
  const chosenInterval = $derived(
    sampling === 'snapshot' ? 0 : (interval ?? 0),
  );
  const settingsChanged = $derived(
    reading !== undefined &&
      (reading.selection !== selection ||
        reading.sampling !== sampling ||
        reading.interval !== chosenInterval),
  );

  async function run() {
    // An interval outside 100 to 10,000 milliseconds sends nothing.
    if (problem !== undefined) return;
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    const asked = chosenInterval;
    reading = { interval: asked, sampling, selection };
    phase = 'reading';
    failure = undefined;
    report = undefined;
    try {
      const result = await transport().execute(
        diagnoseQueue,
        diagnosisRequest({
          connectionId: host().scope.connectionId,
          namespace,
          taskQueue,
          selection,
          sampling,
          interval,
        }),
        { signal: mine.signal, timeoutMs: diagnosisTimeout(asked) },
      );
      if (mine.signal.aborted) return;
      report = result;
    } catch (cause) {
      if (mine.signal.aborted) return;
      if (!(cause instanceof TemporalOperationError)) throw cause;
      if (cause.detail.code === 'CANCELED') return;
      failure = cause.detail;
    }
    phase = 'idle';
  }

  const anyTwo = $derived(
    report?.rows.some((row) => row.samples.length === 2) ?? false,
  );
  const anySame = $derived(
    report?.rows.some((row) => sameStatistics(row)) ?? false,
  );

  const workerHref = (workerInstanceKey: string) =>
    resolveLink(host().links, 'workers', {
      connectionId: host().scope.connectionId,
      namespace,
      workerInstanceKey,
    });
  const taskQueueHref = (taskType: string) =>
    resolveLink(host().links, 'task-queue', {
      connectionId: host().scope.connectionId,
      namespace,
      taskQueue,
      taskType,
    });
  const versionHref = (deployment: string, buildId: string) =>
    resolveLink(host().links, 'deployments', {
      connectionId: host().scope.connectionId,
      namespace,
      deploymentName: deployment,
      buildId,
    });

  const count = (value: number | undefined) =>
    value === undefined ? 'Not reported' : String(value);
  const windowFor = (row: QueueDiagnosis['rows'][number]) => {
    const to = row.samples[row.samples.length - 1]?.observedAt ?? 0;
    return { from: Math.max(0, to - 60_000), to };
  };
</script>

<div class="diagnosis" data-queue-diagnosis>
  <div class="controls">
    <div class="field types">
      <SegmentedControl
        id="diagnose-type"
        label="Task types"
        value={selection}
        onValueChange={(next) => (chosen = next as Selection)}
        overflow="select"
      >
        <Segment value="workflow">Workflow</Segment>
        <Segment value="activity">Activity</Segment>
        <Segment value="both">Workflow and Activity</Segment>
        <Segment value="nexus">Nexus</Segment>
      </SegmentedControl>
    </div>
    <div class="field sampling">
      <SegmentedControl
        id="diagnose-sampling"
        label="Observations"
        bind:value={sampling}
      >
        <Segment value="snapshot">One snapshot</Segment>
        <Segment value="two">Two samples</Segment>
      </SegmentedControl>
    </div>
    {#if sampling === 'two'}
      <div class="interval">
        <NumberInput
          id="diagnose-interval"
          label="Time between samples"
          adornment="ms"
          description={problem === undefined
            ? 'From 100 to 10,000.'
            : undefined}
          value={interval}
          onValueChange={(next) => (interval = next)}
          error={problem}
        />
      </div>
    {/if}
    <div class="field action">
      <Button
        variant="secondary"
        size="md"
        label="Run diagnosis"
        onclick={() => void run()}
        disabled={phase !== 'idle' || problem !== undefined}
      />
    </div>
  </div>

  {#if phase === 'reading' && reading !== undefined}
    <InlineLoading
      status="active"
      description={reading.interval > 0
        ? `Reading two samples ${reading.interval.toLocaleString('en-US')} ms apart`
        : 'Reading the queue'}
    />
  {/if}

  {#if failure !== undefined}
    <div data-diagnosis-failed={failure.code}>
      <Callout variant="danger" title="The diagnosis did not finish">
        <ErrorMessage message={failure.message} code={failure.code}>
          No partial report is shown, because the gateway returns a diagnosis
          only when it can state every row. Read one task type at a time, or try
          again.
        </ErrorMessage>
      </Callout>
    </div>
  {:else if report !== undefined}
    <Text variant="caption" as="p" data-diagnosis-read>
      Read at {clock(report.observedAt)} UTC. A finding says what Temporal reported;
      it does not prove why.{#if anyTwo}{' '}Two samples are a short window, and
        Temporal may cache approximate statistics{#if anySame}, so a pair that
          does not change cannot show the backlog is steady{/if}.{/if}
    </Text>
    {#if settingsChanged}
      <Text variant="caption" as="p" role="status">
        This report uses the previous settings. Run diagnosis to update it.
      </Text>
    {/if}

    {#each report.rows as row (row.queue.taskType)}
      {@const denied = deniedCode(row)}
      {@const unavailable = firstUnavailable(row)}
      {@const lastSample = row.samples[row.samples.length - 1]}
      <div data-diagnosis-row={row.queue.taskType}>
        <Section
          title={taskTypeWord[row.queue.taskType]}
          level={3}
          description={rowDescription(row, pageTaskType)}
        >
          <div class="report-row">
            {#if denied !== undefined}
              <Callout
                variant="warning"
                title={`This connection may not read the ${row.queue.taskType} queue`}
              >
                Nothing about it was read, so there are no observations,
                telemetry or workers for it. The other task types are
                unaffected.{' '}<code class="error-code">{denied}</code>
              </Callout>
            {:else}
              <ul
                class="findings"
                aria-label={`Findings, ${row.queue.taskType}`}
              >
                {#each orderedFindings(row) as finding (finding.code + finding.summary)}
                  <li data-finding={finding.code}>
                    <p class="finding">
                      <Badge size="sm" variant={findingTone[finding.code]}>
                        {findingTitle[finding.code]}
                      </Badge>
                      <span>{finding.summary}</span>
                    </p>
                    <Collapsible
                      variant="flat"
                      trigger="Evidence and next check"
                    >
                      <div class="evidence">
                        <Text variant="caption" as="p">
                          {finding.evidence.map(evidenceText).join('; ')}
                        </Text>
                        {#if finding.nextCheck}<Text variant="caption" as="p">
                            Next check: {finding.nextCheck}
                          </Text>{/if}
                      </div>
                    </Collapsible>
                  </li>
                {/each}
              </ul>

              <Collapsible
                variant="flat"
                trigger={`${taskTypeWord[row.queue.taskType]} observations`}
              >
                <div class="row">
                  <FitTable
                    caption={`Observations, ${row.queue.taskType}`}
                    columns={[
                      {
                        key: 'measure',
                        label: 'Observation',
                        rowHeader: true,
                        custom: true,
                      },
                      ...observationColumns(row).map((column) => ({
                        ...column,
                        custom: true,
                      })),
                    ]}
                    rows={observationRows(row)}
                  >
                    {#snippet cell({ value })}
                      {#if String(value) === 'Unavailable' || String(value) === 'Not reported by the server'}<span
                          class="muted"
                        >
                          {String(value)}
                        </span>{:else}{String(value)}{/if}
                    {/snippet}
                  </FitTable>
                  {#if hasUnavailable(row) && unavailable !== undefined}
                    <Text variant="caption" as="p">
                      Unavailable: {reasonText(unavailable)}.{' '}<code
                        class="error-code"
                      >
                        {unavailable}
                      </code>
                    </Text>
                  {/if}
                  <Text variant="caption" as="p">
                    Pollers are recent observations, not a guarantee that a
                    Worker is alive now.
                  </Text>

                  {#if lastSample !== undefined && lastSample.versions.state === 'reported'}
                    <FitTable
                      caption={`Routed versions, ${row.queue.taskType}`}
                      columns={[
                        {
                          key: 'version',
                          label: 'Routed version',
                          rowHeader: true,
                          monospace: true,
                        },
                        {
                          key: 'pollers',
                          label: 'Recent pollers with this version',
                        },
                        {
                          key: 'unknown',
                          label: 'Pollers with no version metadata',
                        },
                      ]}
                      rows={versionRows(lastSample)}
                    />
                  {:else}
                    <Text variant="caption" as="p">
                      Routed versions: {lastSample?.versions.state ===
                      'unavailable'
                        ? 'Unavailable'
                        : 'Not reported by the server'}.
                    </Text>
                  {/if}

                  <div class="block">
                    <Text variant="h4" as="h4">
                      {taskTypeWord[row.queue.taskType]} telemetry in this report
                    </Text>
                    {#if row.telemetry}
                      <TelemetryResult
                        outcome={outcomeOf(row.telemetry)}
                        queue={taskQueue}
                        taskType={row.queue.taskType}
                        period={windowFor(row)}
                      />
                    {:else}
                      <Text variant="caption" as="p">
                        No metrics source is installed here, so this report
                        makes no finding about slots, CPU, memory or downstream
                        latency.
                      </Text>
                    {/if}
                  </div>

                  <div class="block">
                    <Text variant="h4" as="h4">Worker Registry</Text>
                    {#if !row.workers}
                      <Text variant="caption" as="p">
                        Not read for this row.
                      </Text>
                    {:else if row.workers.state === 'unavailable'}
                      <Text as="p">
                        {reasonText(row.workers.code)}, so there are no
                        per-Worker slot counts. That is not the same as no
                        Workers.{' '}<code class="error-code">
                          {row.workers.code}
                        </code>
                      </Text>
                    {:else if row.workers.state === 'unreported'}
                      <Text as="p">
                        The server reports no Worker Registry data for this
                        queue.
                      </Text>
                    {:else}
                      {@const workers = row.workers.data}
                      {#if workers.entries.length > 0}
                        <FitTable
                          caption={`Workers, ${row.queue.taskType}`}
                          columns={[
                            {
                              key: 'worker',
                              label: 'Worker',
                              rowHeader: true,
                              custom: true,
                              identifier: true,
                            },
                            { key: 'status', label: 'Status' },
                            {
                              key: 'heartbeat',
                              label: 'Heartbeat at',
                              custom: true,
                            },
                            {
                              key: 'used',
                              label: 'Slots in use',
                              custom: true,
                            },
                            {
                              key: 'available',
                              label: 'Slots available',
                              custom: true,
                            },
                            {
                              key: 'resources',
                              label: 'CPU and memory',
                              custom: true,
                            },
                          ]}
                          rows={workers.entries.map((entry) => ({
                            id: entry.workerInstanceKey,
                            worker: entry.workerInstanceKey,
                            workerHref: workerHref(entry.workerInstanceKey),
                            status: workerState(
                              entry.status,
                              entry.heartbeatTime === undefined
                                ? undefined
                                : report!.observedAt -
                                    preciseMilliseconds(entry.heartbeatTime),
                            ),
                            heartbeat:
                              entry.heartbeatTime === undefined
                                ? entry.detailUnavailable
                                  ? 'Unavailable'
                                  : 'Not reported'
                                : clock(
                                    preciseMilliseconds(entry.heartbeatTime),
                                  ),
                            used: entry.detailUnavailable
                              ? 'Unavailable'
                              : count(entry.slotsUsed),
                            available: entry.detailUnavailable
                              ? 'Unavailable'
                              : count(entry.slotsAvailable),
                            resources: entry.detailUnavailable
                              ? 'Unavailable'
                              : entry.cpuUtilization === undefined &&
                                  entry.memoryUtilization === undefined
                                ? 'Not reported'
                                : `${entry.cpuUtilization === undefined ? 'CPU not reported' : `CPU ${percent(entry.cpuUtilization)}`}, ${entry.memoryUtilization === undefined ? 'memory not reported' : `memory ${percent(entry.memoryUtilization)}`}`,
                          }))}
                        >
                          {#snippet cell({ row: entry, key, value })}
                            {#if key === 'worker'}
                              {#if entry.workerHref}<Link
                                  href={String(entry.workerHref)}
                                >
                                  <code>{String(value)}</code>
                                </Link>{:else}<code>{String(value)}</code>{/if}
                            {:else if String(value) === 'Unavailable' || String(value) === 'Not reported'}<span
                                class="muted"
                              >
                                {String(value)}
                              </span>{:else}{String(value)}{/if}
                          {/snippet}
                        </FitTable>
                        {#if workers.entries.some((entry) => entry.detailUnavailable)}
                          {@const code = workers.entries.find(
                            (entry) => entry.detailUnavailable,
                          )?.detailUnavailable}
                          <Text variant="caption" as="p">
                            Unavailable: {reasonText(code ?? '')}.{' '}<code
                              class="error-code"
                            >
                              {code}
                            </code>
                          </Text>
                        {/if}
                      {:else}
                        <Text as="p">
                          The Worker Registry lists no Workers for this queue.
                        </Text>
                      {/if}
                      <Text variant="caption" as="p">
                        Slots, CPU and memory are one Worker's last heartbeat,
                        not the whole fleet.{#if workers.hasMore}{' '}More
                          Workers poll this queue than the ten read, so this
                          list is not complete.{/if}
                      </Text>
                    {/if}
                  </div>
                </div>
              </Collapsible>
            {/if}
          </div>
        </Section>
      </div>
    {/each}

    <Collapsible
      variant="flat"
      trigger={`Follow-up reads the report suggests (${report.followUps.length})`}
    >
      <div class="follow">
        <Text variant="caption" as="p">
          Each is a typed call you can make under your own authorization. None
          is run for you.
        </Text>
        <ul class="links">
          {#each report.followUps as item, index (index)}
            <li>
              {#if item.operation === 'task-queue.section'}
                <code>task-queue.section</code>
                {#if taskQueueHref(item.input.queue.taskType)}<Link
                    href={taskQueueHref(item.input.queue.taskType) ?? ''}
                  >
                    Read {item.input.section}, {item.input.queue.taskType}
                  </Link>{:else}Read {item.input.section}, {item.input.queue
                    .taskType}{/if}
              {:else if item.operation === 'worker.describe'}
                <code>worker.describe</code>
                {#if workerHref(item.input.workerInstanceKey)}<Link
                    href={workerHref(item.input.workerInstanceKey) ?? ''}
                  >
                    Describe <code>{item.input.workerInstanceKey}</code>
                  </Link>{:else}Describe
                  <code>{item.input.workerInstanceKey}</code>{/if}
              {:else}
                <code>deployment.describe-version</code>
                {#if versionHref(item.input.deployment, item.input.buildId)}<Link
                    href={versionHref(
                      item.input.deployment,
                      item.input.buildId,
                    ) ?? ''}
                  >
                    Describe <code>
                      {item.input.deployment}/{item.input.buildId}
                    </code>
                  </Link>{:else}Describe
                  <code>{item.input.deployment}/{item.input.buildId}</code>{/if}
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    </Collapsible>
  {/if}
</div>

<style>
  /* A SegmentedControl draws its box 3px past its layout on every side (room for its focus ring,
     taken back with a negative margin), so when the controls are the last row of the section their
     box ends past the section's own bottom and reads as content closer than the section step to the
     next section. A step of room under the block holds the box inside the section. */
  .diagnosis {
    display: grid;
    gap: var(--cinder-space-4);
    padding-block-end: var(--cinder-space-1);
  }
  /* Keep the fields together and align the action with them when the row has room. */
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-5) var(--cinder-space-4);
    align-items: end;
    min-inline-size: 0;
    max-inline-size: 100%;
  }
  .field {
    min-inline-size: 0;
    max-inline-size: 100%;
  }
  /* The task types fall back to a Select when the strip does not fit, and Cinder keeps the strip
     in the document as an absolutely positioned, hidden measurer as wide as its segments. On a
     phone, with a wider font than the one the page was drawn in, that box is wider than the page
     and would scroll it sideways. Clip the measurer and leave room for the focus ring and the
     Select's extended touch target. */
  .types {
    position: relative;
    overflow: clip;
    overflow-clip-margin: 4px;
    @media (any-pointer: coarse) {
      overflow-clip-margin: var(--cinder-space-2);
    }
  }
  /* Give Cinder enough room for the segments while allowing the fields to shrink on phones. */
  .types {
    flex: 0 1 24rem;
  }
  .sampling {
    flex: 0 1 14rem;
  }
  .interval {
    inline-size: 20rem;
    max-inline-size: 100%;
  }
  .block,
  .follow,
  .report-row,
  .row,
  .evidence {
    display: grid;
    gap: var(--cinder-space-3);
    min-inline-size: 0;
  }
  .row {
    gap: var(--cinder-space-5);
  }
  .report-row {
    gap: var(--cinder-space-2);
    padding-block-end: var(--cinder-space-2);
  }
  .findings {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
  }
  .findings li {
    display: grid;
    gap: var(--cinder-space-1);
    padding-block: var(--cinder-space-3);
    border-block-start: 1px solid var(--cinder-border-faint);
  }
  .findings li:first-child {
    border-block-start: 0;
    padding-block-start: 0;
  }
  .findings li:last-child {
    padding-block-end: 0;
  }
  .finding {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: baseline;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
  .links {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: var(--cinder-space-2);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
</style>

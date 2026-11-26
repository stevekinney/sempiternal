<script lang="ts">
  // connection.status: one timestamped snapshot of a namespace, up to four Task Queues and up to eight
  // exact Runs. Each child is its own read, so each carries its own time or its own error, and one
  // failing child never blanks the page. The browser repeats the snapshot; it does not stream.
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Button, Callout, Checkbox, CheckboxGroup, Link, PageHeader, Section, Select, Spotlight, Text } from '@lostgradient/cinder';
  import { doctorChecks, type DoctorStatus } from '../sample-observations';
  import { runHref, taskQueueHref } from '../links';
  import { maxStatusQueues, maxStatusRuns, statusCodeText, statusQueues, statusRunChoices, statusScenarios, takeSnapshot, localTime, type Observation, type StatusScenario } from '../sample-operator';
  import { deepLink } from '../state.svelte';

  const scenarioLink = statusScenarios.find((item) => item.value === deepLink.parameters.scenario)?.value;
  let scenario = $state<StatusScenario>(scenarioLink ?? 'partial');
  const full = deepLink.parameters.limits === 'full';
  let queueChoice = $state<Record<string, boolean>>(Object.fromEntries(statusQueues.map((name, index) => [name, full ? index < maxStatusQueues : ['orders', 'billing', 'notifications'].includes(name)])));
  let runChoice = $state<Record<string, boolean>>(Object.fromEntries(statusRunChoices.map((item, index) => [item.historyId, full ? index < maxStatusRuns : index < 5])));
  if (deepLink.parameters.limits === 'none') {
    queueChoice = {};
    runChoice = {};
  }
  const queues = $derived(statusQueues.filter((name) => queueChoice[name]));
  const runs = $derived(statusRunChoices.filter((item) => runChoice[item.historyId]).map((item) => item.historyId));

  let snapshotNumber = $state(1);
  const take = (number: number) => takeSnapshot({ scenario, queues, runs, snapshot: number - 1 });
  let snapshot = $state(take(1));
  /** What the shown snapshot sampled, so a changed selection is called out until the next one. */
  let sampled = $state(`${scenario}|${queues.join()}|${runs.join()}`);
  const stale = $derived(sampled !== `${scenario}|${queues.join()}|${runs.join()}`);
  function refresh() {
    snapshotNumber += 1;
    snapshot = take(snapshotNumber);
    sampled = `${scenario}|${queues.join()}|${runs.join()}`;
  }

  const queueFull = $derived(queues.length >= maxStatusQueues);
  const runFull = $derived(runs.length >= maxStatusRuns);

  type Child = Observation<unknown>;
  const children = $derived<Child[]>([snapshot.connection, ...snapshot.queues.map((item) => item.observation), ...snapshot.executions.map((item) => item.observation)]);
  const answered = $derived(children.filter((item) => item.state === 'observed').length);
  const needsHost = $derived(children.filter((item) => item.state === 'host-configuration-required').length);
  const failed = $derived(children.filter((item) => item.state === 'unavailable').length);
  const failingCheck = $derived(snapshot.connection.state === 'observed' && !snapshot.connection.data.ok);
  const tone = $derived(failed || needsHost || failingCheck ? ('warning' as const) : ('online' as const));
  const headline = $derived(`${answered} of ${children.length} reads answered`);
  const duration = $derived(snapshot.completedAt - snapshot.startedAt);

  const word = (status: DoctorStatus) => (status === 'pass' ? 'Pass' : status === 'fail' ? 'Fail' : 'Skipped');
  const checkRows = $derived(
    snapshot.connection.state === 'observed'
      ? doctorChecks.map((item) => {
          const check = snapshot.connection.state === 'observed' ? snapshot.connection.data.checks[item.key] : undefined;
          return { id: item.key, check: item.label, status: check?.status ?? 'skip', message: check?.message ?? '' };
        })
      : [],
  );
  const queueRows = $derived(
    snapshot.queues.map((item) => ({
      id: item.queue,
      queue: item.queue,
      queueHref: taskQueueHref(item.queue),
      at: localTime(item.observation.observedAt),
      result: item.observation.state === 'observed' ? 'Observed' : 'Unavailable',
      found: item.observation.state === 'observed' ? item.observation.data.summary : '',
      backlog: item.observation.state === 'observed' ? `${item.observation.data.backlog} waiting, oldest ${item.observation.data.age}` : '',
      pollers: item.observation.state === 'observed' ? item.observation.data.pollers : '',
      code: item.observation.state === 'unavailable' ? item.observation.code : '',
    })),
  );
  const runRows = $derived(
    snapshot.executions.map((item) => ({
      id: item.historyId,
      run: item.workflowId,
      runHref: runHref({ workflowId: item.workflowId, runId: item.runId }),
      at: localTime(item.observation.observedAt),
      result: item.observation.state === 'observed' ? 'Observed' : 'Unavailable',
      status: item.observation.state === 'observed' ? item.observation.data.status : '',
      type: item.observation.state === 'observed' ? item.observation.data.workflowType : '',
      closed: item.observation.state === 'observed' ? (item.observation.data.closeTime ? `closed ${localTime(Date.parse(item.observation.data.closeTime), false)}` : 'still open') : '',
      code: item.observation.state === 'unavailable' ? item.observation.code : '',
    })),
  );
</script>

<PageHeader headingLevel={1} title="Project status" description={`Namespace ${snapshot.namespace}. One snapshot of the connection, the Task Queues you pick and the exact Runs you pick. Examples.`}>
  {#snippet actions()}<Button variant="primary" size="sm" label="Refresh snapshot" onclick={refresh} />{/snippet}
</PageHeader>

<Callout variant="neutral" title="The browser takes repeated snapshots">
  Each time you refresh, this page asks for a new snapshot. Between refreshes it is not watching anything. The command line can stream samples instead: <code>temporal connection status --watch</code> prints a versioned NDJSON record for each sample and one when it ends. That stream is the CLI's, and this page does not have it.
</Callout>

<div class="focal">
  <Spotlight value={headline} status={tone} statusLabel={`Snapshot ${snapshotNumber}`} />
  <Text variant="caption">
    Started {localTime(snapshot.startedAt)}, finished {localTime(snapshot.completedAt)}, {duration} ms later. Each read below has its own time, so the page is a set of observations that are close together, not one moment.
    {#if stale}<strong class="stale"> The selection has changed since this snapshot. Refresh to include it.</strong>{/if}
  </Text>
</div>

<Section title="Connection" level={2} description="Doctor's five read-only checks, as one child of the snapshot.">
  {#if snapshot.connection.state === 'host-configuration-required'}
    <Callout variant="neutral" title="Connection diagnostics need host configuration">
      The gateway behind this page has no doctor handler, so it cannot run connection diagnostics. This is not a failed check. The rest of the snapshot is unaffected. Whoever runs the host installs a doctor handler, as the CLI and the STDIO MCP server do when started with a profile. Checked {localTime(snapshot.connection.observedAt)}.
    </Callout>
  {:else if snapshot.connection.state === 'unavailable'}
    <Callout variant="warning" title="Connection diagnostics did not answer">
      {statusCodeText[snapshot.connection.code] ?? 'The read failed'}. Observed {localTime(snapshot.connection.observedAt)}. The Task Queues and Runs below were read separately. <code class="error-code">{snapshot.connection.code}</code>
    </Callout>
  {:else}
    <div class="verdict">
      <StatusBadge word={snapshot.connection.data.ok ? 'Healthy' : 'Failed'} />
      <Text variant="caption" as="span">Observed {localTime(snapshot.connection.observedAt)}. {snapshot.connection.data.ok ? 'Every check that ran passed.' : 'Doctor answered, and a check failed. The checks that depend on it were skipped, not failed.'}</Text>
    </div>
    <FitTable
      caption="Connection checks"
      columns={[
        { key: 'check', label: 'Check', rowHeader: true },
        { key: 'status', label: 'Result', custom: true },
        { key: 'message', label: 'What it found', custom: true },
      ]}
      rows={checkRows}
    >
      {#snippet cell({ key, value })}{#if key === 'status'}<StatusBadge word={word(value as DoctorStatus)} tone={value === 'pass' ? 'success' : value === 'fail' ? 'danger' : 'neutral'} />{:else}<span class="wrap">{String(value)}</span>{/if}{/snippet}
    </FitTable>
  {/if}
</Section>

<Section title="Task Queues" level={2} description={`${queues.length} of ${maxStatusQueues} selected.`}>
  {#if !queueRows.length}
    <Text>No Task Queue is selected. The snapshot still reports the connection and any Runs.</Text>
  {:else}
    <FitTable
      caption="Task Queues in this snapshot"
      columns={[
        { key: 'queue', label: 'Task Queue', rowHeader: true, monospace: true },
        { key: 'result', label: 'Result', custom: true },
        { key: 'found', label: 'What it found', custom: true },
        { key: 'at', label: 'Time of read', custom: true },
      ]}
      rows={queueRows}
    >
      {#snippet cell({ row, key, value })}
        {#if key === 'result'}
          <StatusBadge word={String(value)} tone={value === 'Observed' ? 'success' : 'danger'} />
        {:else if key === 'found'}
          {#if row.code}
            <span class="wrap"><code>{String(row.code)}</code>. {statusCodeText[String(row.code)] ?? 'The read failed'}. Nothing is known about this queue from this snapshot.</span>
          {:else}
            <span class="wrap">{String(value)} <Badge size="sm" variant={row.pollers === 0 ? 'warning' : 'neutral'}>{String(row.pollers)} {row.pollers === 1 ? 'poller' : 'pollers'}</Badge> <Text variant="caption" as="span">{String(row.backlog)}</Text></span>
          {/if}
        {:else}
          <span class="when">{String(value)}</span>
        {/if}
      {/snippet}
    </FitTable>
  {/if}
</Section>

<Section title="Runs" level={2} description={`${runs.length} of ${maxStatusRuns} selected. Each is read as one exact Run.`}>
  {#if !runRows.length}
    <Text>No Run is selected. Pick exact Runs below to see each one's status in the next snapshot.</Text>
  {:else}
    <FitTable
      caption="Exact Runs in this snapshot"
      columns={[
        { key: 'run', label: 'Workflow ID', rowHeader: true, monospace: true },
        { key: 'result', label: 'Result', custom: true },
        { key: 'status', label: 'What it found', custom: true },
        { key: 'at', label: 'Time of read', custom: true },
      ]}
      rows={runRows}
    >
      {#snippet cell({ row, key, value })}
        {#if key === 'result'}
          <StatusBadge word={String(value)} tone={value === 'Observed' ? 'success' : 'danger'} />
        {:else if key === 'status'}
          {#if row.code}
            <span class="wrap"><code>{String(row.code)}</code>. {statusCodeText[String(row.code)] ?? 'The read failed'}. This Run's status is not known from this snapshot.</span>
          {:else}
            <span class="wrap"><StatusBadge word={String(value)} /> <code>{String(row.type)}</code>, {String(row.closed)}</span>
          {/if}
        {:else}
          <span class="when">{String(value)}</span>
        {/if}
      {/snippet}
    </FitTable>
  {/if}
</Section>

<Section title="What to sample" level={2} description="Picks apply to the next snapshot. All selections must belong to the namespace above.">
  <div class="picks">
    <CheckboxGroup label="Task Queues" description={`Up to ${maxStatusQueues}. ${queues.length} selected.${queueFull ? ' That is the limit; clear one to pick another.' : ''}`}>
      {#each statusQueues as name (name)}
        <Checkbox id={`pick-queue-${name}`} label={name} bind:checked={() => !!queueChoice[name], (value) => (queueChoice[name] = value)} disabled={queueFull && !queueChoice[name]} />
      {/each}
    </CheckboxGroup>
    <CheckboxGroup label="Exact Runs" description={`Up to ${maxStatusRuns}. ${runs.length} selected.${runFull ? ' That is the limit; clear one to pick another.' : ''}`}>
      {#each statusRunChoices as item (item.historyId)}
        <Checkbox id={`pick-run-${item.historyId}`} label={`${item.workflowId}, ${item.status}`} bind:checked={() => !!runChoice[item.historyId], (value) => (runChoice[item.historyId] = value)} disabled={runFull && !runChoice[item.historyId]} />
      {/each}
    </CheckboxGroup>
  </div>
  <div class="example">
    <Select id="status-scenario" size="sm" label="Example: how the reads go" value={scenario} onValueChange={(next: string) => (scenario = next as StatusScenario)} options={statusScenarios} />
    <Button variant="secondary" label="Take a new snapshot" onclick={refresh} />
  </div>
  <Text variant="caption">Each Task Queue and Run is read with its own permission, so a connection can see some and not others. {#if scenario === 'partial'}In this example the third Task Queue timed out, one Run is not authorized and another is not found; everything else answered.{:else if scenario === 'all-failed'}In this example every read failed, and the page still reports each failure with its own time.{/if}</Text>
</Section>

<style>
  .focal { display: grid; gap: var(--cinder-space-2); }
  .verdict { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  .picks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: var(--cinder-space-6); align-items: start; }
  .example { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: end; }
  .when { font-family: var(--cinder-font-mono); font-size: 0.9em; white-space: nowrap; }
  .wrap { overflow-wrap: anywhere; }
  .stale { font-weight: 600; }
  code { font-family: var(--cinder-font-mono); }
</style>

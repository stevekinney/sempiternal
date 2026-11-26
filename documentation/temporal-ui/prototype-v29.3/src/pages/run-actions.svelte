<script lang="ts">
  import { untrack } from 'svelte';
  // One action at a time: the list says what each action does and whether it is available here,
  // and the panel walks the chosen one from choice, to preview, to confirmation, to verification.
  import { Badge, Button, Callout, ChoiceGrid, Collapsible, FormField, InlineLoading, Input, Link, SelectableRow, Select, Steps, Text } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, type CapabilityKind } from '../sample-operator';
  import RunFrame from '../components/run-frame.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import { href, runHref } from '../links';
  import { deploymentVersions, openAtMs, pollers, resetRunId, runs, seconds } from '../sample';
  import { exampleDigest, planWindow, resetPageSize, samplePlan, type PlanSample } from '../sample-plans';
  import { deepLink, prototype, type VersionOverride } from '../state.svelte';

  const sample = $derived(runs[prototype.runId]);
  const scenario = $derived(prototype.scenario);
  const closed = $derived(scenario === 'closed');
  /** A run that has closed is no longer paused, whatever it was. */
  const paused = $derived(prototype.paused && !closed);
  /** What the Pause row does now: pause a running run, resume a paused one. */
  const verb = $derived(paused ? 'resume' : 'pause');
  const hasWorker = $derived(scenario === 'open-polling');
  // An open run has the history and the work it had reached by now; a closed one has all of it. Reset points, what a reset runs again and an export read the same slice the History tab does.
  const reached = $derived(closed ? null : openAtMs(sample));
  const events = $derived(sample.events.filter((event) => reached === null || event.timeMs <= reached));
  const items = $derived(sample.items.filter((work) => reached === null || work.from <= reached));
  /** The builds a worker is polling for right now. */
  const polledBuilds = $derived(hasWorker ? pollers.map((item) => item.build) : []);

  /** Walk a command's steps; `last` is how many of them can finish (a verify step can be left waiting). */
  function run(setter: (value: number) => void, last = 4) {
    setter(1);
    setTimeout(() => setter(Math.min(3, last)), 500);
    setTimeout(() => setter(last), 1300);
  }
  let versionStage = $state(-1);
  /** The Pause or Resume command whose steps are on screen, if any. */
  let command = $state<{ verb: 'pause' | 'resume'; stage: number } | null>(null);
  /** The reviewed action open on this tab, if any. A new run, scenario or choice closes it. */
  const linkedReview = deepLink.parameters.review;
  let reviewing = $state<'reset' | 'cancel' | 'terminate' | 'delete' | null>(linkedReview === 'reset' || linkedReview === 'cancel' || linkedReview === 'terminate' || linkedReview === 'delete' ? linkedReview : null);
  // A new choice starts the version flow over.
  $effect(() => {
    void overrideType;
    void overrideBuild;
    versionStage = -1;
  });
  // What `connection.capabilities` reported for each action's exact call. The example control on the
  // chosen action overrides it. Pause starts as disabled, because the host's evidence says so.
  const operations: Record<string, string> = { reset: 'workflow.reset', version: 'workflow.change-version', cancel: 'workflow.request-cancellation', terminate: 'workflow.terminate', delete: 'workflow.delete' };
  /** One row is Pause while the run is running and Resume once it is paused, and each is its own call with its own report. */
  const pauseOperation = (paused: boolean) => (paused ? 'workflow.resume' : 'workflow.pause');
  const operationOf = (id: string) => (id === 'pause' ? pauseOperation(paused) : operations[id]);
  /** These apply from a reviewed plan, so a plan-only host holds nothing back. */
  const throughPlan = new Set(['reset', 'cancel', 'terminate', 'delete']);
  // The example control and the address name the call they stand for, so the row's reason line and the panel always read the same report.
  let override = $state<{ operation: string; kind: CapabilityKind } | null>(deepLink.parameters.capability ? { operation: operationOf(prototype.action) ?? '', kind: capabilityFromLink(deepLink.parameters.capability) } : null);
  // Pause starts as disabled, because the host's evidence says so; Resume is offered, or a paused run would have no way out.
  const kindOfOperation = (operation: string): CapabilityKind => (override && override.operation === operation ? override.kind : operation === 'workflow.pause' ? 'disabled' : 'available');
  const heldBy = (id: string) => {
    const kind = kindOfOperation(operationOf(id) ?? '');
    return operationOf(id) !== undefined && capabilityCopy[kind].blocks && !(kind === 'plan-required' && throughPlan.has(id)) ? kind : null;
  };
  // What a row says in place of its description when this connection holds the action back: short, and its own, since each connection can report a different thing.
  const heldNote: Partial<Record<CapabilityKind, string>> = {
    disabled: 'Turned off on this connection',
    unsupported: 'Not supported on this connection',
    'not-installed': 'Not installed on this host',
    'host-configuration': 'The host has not set this up',
    unauthenticated: 'Sign in to use it',
    forbidden: 'You are not allowed',
    'invalid-input': 'Cannot be checked',
    'runtime-forbidden': 'Refused for this caller',
    'plan-required': 'Only from a reviewed plan',
  };

  // The list of actions, each with what it does and whether this run and this connection allow it.
  const actions = $derived([
    { id: 'reset' as const, title: 'Reset to an earlier point', description: 'Start a new run from a completed workflow task', available: true },
    { id: 'version' as const, title: 'Change the worker version', description: 'Choose which build runs the next workflow task', available: !closed },
    { id: 'cancel' as const, title: 'Request cancellation', description: 'Ask the workflow to stop; its code decides how', available: !closed },
    { id: 'terminate' as const, title: 'Terminate', description: 'Stop it now; the code gets no say', available: !closed },
    { id: 'delete' as const, title: 'Delete this run', description: 'Remove a closed run and its history', available: closed },
    paused
      ? { id: 'pause' as const, title: 'Resume', description: 'Let its workflow tasks run again', available: !closed }
      : { id: 'pause' as const, title: 'Pause', description: 'Hold its workflow tasks until resumed', available: !closed },
    { id: 'export' as const, title: 'Export', description: 'Download the history for replay or a redacted timeline', available: true },
  ].map((action) => ({ ...action, held: heldBy(action.id) })));
  /** Rows this run's state rules out sit together under one line that says why, so the reason is stated once. */
  const available = $derived(actions.filter((action) => action.available));
  const unavailable = $derived(actions.filter((action) => !action.available));
  const unavailableHeading = $derived(closed ? 'For open runs only' : 'For closed runs only');
  /** The line under a row's title: what the action does, or why this connection holds it back. */
  const describe = (action: (typeof actions)[number]) => (action.held ? (heldNote[action.held] ?? capabilityCopy[action.held].label) : action.description);
  /** The phone's select has no second line, so a row that cannot be used says so after its name. */
  const optionLabel = (action: (typeof actions)[number]) => (action.available ? (action.held ? `${action.title} (${(heldNote[action.held] ?? capabilityCopy[action.held].label).toLowerCase()})` : action.title) : `${action.title} (${unavailableHeading.slice(4)})`);
  const chosen = $derived(actions.find((action) => action.id === prototype.action) ?? actions[0]);
  function chooseAction(id: typeof prototype.action) {
    prototype.action = id;
    deepLink.parameters = { ...deepLink.parameters, action: id };
    history.replaceState(null, '', href('run-actions', { ...deepLink.parameters, action: id }));
  }
  // A run that closes, or is open, while an action the run cannot take is chosen moves to Reset, which any run can take.
  // An address that names the action keeps it on arrival: its page says why it cannot be taken.
  let landed = false;
  $effect(() => {
    void scenario;
    untrack(() => {
      if (!landed) {
        landed = true;
        if (deepLink.parameters.action) return;
      }
      if (!chosen.available) chooseAction('reset');
    });
  });
  // The panel names the call it would send. For the Pause row that is Pause while the run is running and Resume once it is paused.
  const panelOperation = $derived(chosen.id === 'pause' ? pauseOperation(verb === 'resume') : (operationOf(chosen.id) ?? ''));
  const panelTitle = $derived(chosen.id === 'pause' ? (verb === 'resume' ? 'Resume' : 'Pause') : chosen.title);
  const panelDescription = $derived(chosen.id === 'pause' ? (verb === 'resume' ? 'Let its workflow tasks run again' : 'Hold its workflow tasks until resumed') : chosen.description);
  const chosenHeld = $derived(chosen.held !== null);
  // Changing the run, the scenario or the action closes the review, but opening the page with one already open keeps it.
  // What the connection reports for the call on screen is part of that: steps that began under one report must not stay under another.
  // A command's steps are kept under the call it was sent as, so they outlast the row turning from Pause to Resume but not a change of what the connection reports for it.
  const situation = () => `${scenario}|${prototype.runId}|${prototype.action}|${kindOfOperation(command ? pauseOperation(command.verb === 'resume') : panelOperation)}`;
  let seen = situation();
  $effect(() => {
    const now = situation();
    if (now === seen) return;
    seen = now;
    // The page settles its run and action from the link as it opens; a review the link itself asked for survives that.
    if (reviewing !== null && reviewing === linkedReview) return;
    reviewing = null;
    versionStage = -1;
    command = null;
  });

  // Reset points: the Workflow Task events a reset can start after, paged ten History events at a time
  // like `workflow.reset-points`. A point names the events before and after it when they are on the same page.
  const eligibleTypes = new Set([6, 7, 8, 9]);
  let loadedPages = $state(1);
  const pageCount = $derived(Math.max(1, Math.ceil(events.length / resetPageSize)));
  const points = $derived(
    Array.from({ length: Math.min(loadedPages, pageCount) }, (_, page) => {
      const slice = events.slice(page * resetPageSize, (page + 1) * resetPageSize);
      return slice.flatMap((event, index) => (eligibleTypes.has(event.typeCode) ? [{ event, previous: slice[index - 1], next: slice[index + 1] }] : []));
    }).flat(),
  );
  const hasMorePoints = $derived(loadedPages < pageCount);
  let eventId = $state(deepLink.parameters.event ?? '');
  $effect.pre(() => {
    void prototype.runId;
    if (!points.some((item) => String(item.event.id) === eventId)) eventId = String(points[0]?.event.id ?? '');
  });
  const point = $derived(points.find((item) => String(item.event.id) === eventId));
  // A point names the events around it only when they are on the same page.
  const around = (previous: { id: number; type: string } | undefined, next: { id: number; type: string } | undefined) =>
    [previous && `After #${previous.id} ${previous.type.toLowerCase()}`, next && `before #${next.id} ${next.type.toLowerCase()}`].filter(Boolean).join(', ');
  const effects = $derived.by(() => {
    if (!point) return null;
    const at = point.event.timeMs;
    return { kept: point.event.id - 1, rerun: items.filter((work) => work.from >= at) };
  });
  // The reset points call returns an ineligible-event error when the Event ID is not a Workflow Task boundary.
  let lookup = $state('');
  let lookupResult = $state<{ ok: boolean; text: string } | null>(null);
  function checkEvent() {
    const id = Number(lookup);
    const found = events.find((event) => event.id === id);
    if (!Number.isInteger(id) || id < 1) lookupResult = { ok: false, text: 'Enter an Event ID, such as 4.' };
    else if (!found) lookupResult = { ok: false, text: `This run has no event #${id}. Its history ends at #${events.length}.` };
    else if (!eligibleTypes.has(found.typeCode)) lookupResult = { ok: false, text: `Event #${id} is a ${found.type.toLowerCase()} event, which a reset cannot start after. Choose a workflow task started, completed, timed out or failed event.` };
    else {
      loadedPages = Math.max(loadedPages, Math.floor((id - 1) / resetPageSize) + 1);
      eventId = String(id);
      lookupResult = { ok: true, text: `Event #${id} is a reset point. It is selected above.` };
    }
  }
  function resetPlan(generation: number): PlanSample {
    const event = point?.event;
    const id = event?.id ?? 0;
    const tail = `…${sample.runId.slice(-6)}`;
    return {
      operation: 'workflow.reset',
      title: `Reset \`${sample.workflowId}\` to event #${id}`,
      action: 'Reset',
      selection: { type: 'exact', count: 1 },
      preconditions: [
        { label: 'Run', value: sample.runId, code: true },
        { label: 'State', value: closed ? 'Closed' : 'Running' },
        { label: 'Reset after', value: `#${id}, ${event?.type.toLowerCase() ?? ''}` },
      ],
      effects: [
        `Starts a new run whose history is kept up to the event before #${id} (${effects?.kept ?? 0} of ${events.length} events).`,
        effects?.rerun.length ? `Runs again: ${effects.rerun.map((work) => `${work.kind} \`${work.name}\``).join(', ')}.` : 'Nothing is run again.',
        closed ? `The closed run ${tail} is left as it is.` : `The current run ${tail} is terminated by the reset.`,
      ],
      limitations: [],
      nativeRecheck: false,
      ...planWindow(generation),
      digest: exampleDigest(`reset:${sample.runId}:${id}:${generation}`),
      observed: { label: 'Seen in Temporal', detail: `Temporal shows the new run …${resetRunId.slice(-6)} open${hasWorker || closed ? '' : ', waiting for a worker to make progress'}` },
      guaranteed: [`Event #${id} is an eligible reset point in run ${tail}.`, `The current run is ${tail}, ${closed ? 'closed' : 'running'}.`, 'You are allowed to reset it.'],
      unknown: ['Whether the Workflow changes again before the reset is dispatched.', 'Whether the new run makes progress. That depends on a worker.'],
    };
  }

  // Worker version. The gateway's change-version command takes one of four overrides.
  const builds = deploymentVersions.filter((item) => item.status !== 'Drained');
  const current = deploymentVersions.find((item) => item.status === 'Current')?.build ?? '';
  let overrideType = $state<'pinned' | 'one-time' | 'auto-upgrade' | 'clear'>('one-time');
  let overrideBuild = $state(builds[0]?.build ?? '');
  const needsBuild = $derived(overrideType === 'pinned' || overrideType === 'one-time');
  const version = $derived(prototype.version);
  const overrideText = $derived(
    version.override.type === 'none' ? 'No override' : version.override.type === 'auto-upgrade' ? 'Override: upgrade automatically' : `Override: ${version.override.type === 'pinned' ? 'pinned to' : 'move once to'} ${version.override.buildId}`,
  );
  // One sentence of consequence for each kind of override, and the build the next workflow task runs on.
  const preview = $derived.by(() => {
    switch (overrideType) {
      case 'pinned':
        return { next: overrideBuild, after: `Stays on ${overrideBuild} until it closes, whatever the deployment routes.` };
      case 'one-time':
        return { next: overrideBuild, after: version.behavior === 'Pinned' ? `Moves once, then stays pinned to ${overrideBuild}.` : 'Moves once, then follows the current build again.' };
      case 'auto-upgrade':
        return { next: current, after: 'Follows whichever build is current, on every workflow task.' };
      default:
        return { next: version.behavior === 'Pinned' ? version.buildId : current, after: `Goes back to the behavior the worker declared: ${version.behavior.toLowerCase()}.` };
    }
  });
  const changesBuild = $derived(preview.next !== version.buildId);
  const targetPolled = $derived(polledBuilds.includes(preview.next));
  const workersOn = (build: string) => polledBuilds.filter((item) => item === build).length;
  // What the deployment says about the build the override names, so the preflight line matches it.
  const preflightText = $derived.by(() => {
    const status = deploymentVersions.find((item) => item.build === overrideBuild)?.status;
    return needsBuild ? `Build ${overrideBuild} is registered${status ? ` and ${status.toLowerCase()}` : ''}` : 'The override names no build';
  });
  const versionSteps = $derived([
    { id: 'preflight', label: 'Preflight', description: preflightText },
    { id: 'dispatch', label: 'Dispatched' },
    { id: 'accepted', label: 'Accepted', description: 'Recorded as a workflow execution options updated event, with your identity' },
    !targetPolled && overrideType === 'one-time'
      ? { id: 'verify', label: 'Waiting to observe', description: `The override clears only when a workflow task runs on ${overrideBuild}, and no worker on that build is polling. The journal keeps this open until one does.` }
      : {
          id: 'verify',
          label: 'Seen in Describe',
          description: overrideType === 'one-time' ? `Describe shows the override cleared, which happens once a workflow task runs on ${overrideBuild}` : 'Describe shows the new override',
        },
  ]);
  // What Temporal answers is the prototype's example: a command can end with an outcome nobody knows.
  const linkedCommand = deepLink.parameters.command;
  let commandOutcome = $state<'succeeds' | 'unknown' | 'fails'>(linkedCommand === 'unknown' ? 'unknown' : linkedCommand === 'fails' ? 'fails' : 'succeeds');
  const unknownOutcome = $derived(commandOutcome === 'unknown');
  function applyVersion() {
    const picked: VersionOverride =
      overrideType === 'clear' ? { type: 'none' } : overrideType === 'auto-upgrade' ? { type: 'auto-upgrade' } : { type: overrideType, buildId: overrideBuild };
    const moved = preview.next;
    const verifiable = targetPolled || overrideType !== 'one-time';
    run((value) => {
      versionStage = value;
      if (unknownOutcome) return;
      if (value === 4 || (!verifiable && value === 3)) {
        prototype.version = {
          ...prototype.version,
          buildId: verifiable ? moved : prototype.version.buildId,
          // A one-time move leaves nothing behind once it lands; until then the override is still set.
          override: picked.type === 'one-time' && verifiable ? { type: 'none' } : picked,
          overrideBy: picked.type === 'none' || (picked.type === 'one-time' && verifiable) ? '' : 'you',
        };
      }
    }, unknownOutcome ? 3 : verifiable ? 4 : 3);
  }

  // Pause and Resume are commands with a read-back: dispatched, accepted, then seen in Describe. The steps
  // that ran stay on screen after the run's state changes, so the evidence is not swapped for the next button.
  // The steps of the command last sent, which are the next verb's to show once the run has changed state.
  const commandSteps = $derived([
    { id: 'preflight', label: 'Preflight', description: `The connection reports ${command?.verb ?? verb} as available` },
    { id: 'dispatch', label: 'Dispatched' },
    { id: 'accepted', label: 'Accepted' },
    { id: 'verify', label: (command?.verb ?? verb) === 'pause' ? 'Seen as paused' : 'Seen as running', description: (command?.verb ?? verb) === 'pause' ? 'Describe shows the run paused' : 'Describe shows the run no longer paused' },
  ]);
  function sendCommand(next: 'pause' | 'resume') {
    run((value) => {
      command = { verb: next, stage: value };
      // Once Describe shows it, the run is paused, or running again, on every tab.
      if (value === 4 && !unknownOutcome) prototype.paused = next === 'pause';
    }, unknownOutcome ? 3 : 4);
  }

  // Export hands the viewer a file. Its size is the real size of what the sample holds.
  type ExportKind = 'replay' | 'redacted';
  let exporting = $state<{ kind: ExportKind; state: 'working' | 'done' | 'failed' } | null>(null);
  let exportTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(exportTimer));
  const sizeOf = (value: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
    return bytes < 1024 ? `${bytes} B` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };
  const exportFile = $derived((kind: ExportKind) => ({
    name: `${sample.workflowId}-${kind === 'replay' ? 'history' : 'timeline'}.json`,
    size: kind === 'replay' ? sizeOf(events) : sizeOf(events.map(({ id, type, timeMs }) => ({ id, type, timeMs }))),
  }));
  function exportNow(kind: ExportKind) {
    exporting = { kind, state: 'working' };
    clearTimeout(exportTimer);
    exportTimer = setTimeout(() => (exporting = { kind, state: commandOutcome === 'fails' ? 'failed' : 'done' }), 800);
  }
  const commandOptions = $derived(
    chosen.id === 'export'
      ? [{ value: 'succeeds', label: 'The export succeeds' }, { value: 'fails', label: 'The export fails' }]
      : [{ value: 'succeeds', label: 'Temporal accepts the command' }, { value: 'unknown', label: 'The outcome is unknown' }],
  );

  const cancelPlan = (generation: number): PlanSample => ({
    ...samplePlan('workflow.request-cancellation', sample.workflowId, { generation }),
    observed: hasWorker
      ? { label: 'Seen in history', detail: 'Temporal shows a cancellation request, then a workflow task after it' }
      : { label: 'Recorded in history', detail: 'Temporal shows the request. No worker is polling, so the workflow has not started to stop' },
  });
  const terminatePlan = (generation: number) => samplePlan('workflow.terminate', sample.workflowId, { generation });
  const deletePlan = (generation: number) => samplePlan('workflow.delete', sample.workflowId, { generation });
  const phoneQuery = '(max-width: 699px)';
  let narrow = $state(false);
  // Four cards with a sentence each need about 14rem apiece; where the panel is narrower than two of those, they stack.
  let cardColumns = $state<1 | 2>(2);
  $effect(() => {
    const media = matchMedia(phoneQuery);
    const sync = () => (narrow = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
  $effect(() => {
    const media = matchMedia('(max-width: 999px)');
    const sync = () => (cardColumns = media.matches ? 1 : 2);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
</script>

{#snippet commandProgress()}
  {#if command}
    <div class="step">
      <Steps steps={commandSteps.map((step, index) => ({ ...step, done: index < command!.stage }))} variant="status" orientation="vertical" label={`${command.verb === 'pause' ? 'Pause' : 'Resume'} progress`} />
      {#if unknownOutcome && command.stage >= 3}{@render unknownBlock(command.verb === 'pause' ? 'The pause' : 'The resume')}{:else}<div class="follow">{@render journalLink()}</div>{/if}
    </div>
  {/if}
{/snippet}

{#snippet row(action: (typeof actions)[number])}
  <SelectableRow class={action.available && !action.held ? '' : 'unavailable'} selected={action.id === chosen.id} selectedState="current" onclick={() => chooseAction(action.id)} density="condensed">
    {#snippet title()}{action.title}{/snippet}
    {#snippet description()}{describe(action)}{/snippet}
  </SelectableRow>
{/snippet}

{#snippet journalLink()}<Link href={href('command-journal')}>See it in the command journal</Link>{/snippet}

<!-- A command whose outcome is not known is not retried: the person checks Temporal first. One shape for every direct command. -->
{#snippet unknownBlock(what: string)}
  <Callout variant="warning" title={`${what} may or may not have happened`}>
    Do not retry. Check the command journal and what Temporal shows first. <code class="error-code">UNKNOWN_OUTCOME</code>
    <br /><Link href={href('command-journal')}>Open the command journal</Link>
  </Callout>
{/snippet}

<RunFrame tab="run-actions">
  <ExampleControls>
    {#if ['version', 'pause', 'export'].includes(chosen.id)}
      <Select id="command-outcome" label="Example: how the command ends" size="sm" bind:value={commandOutcome} options={commandOptions} />
    {/if}
  </ExampleControls>

  <div class="workspace">
    {#if narrow}
      <Select id="action" label="Action" value={chosen.id} onValueChange={(next: string) => chooseAction(next as typeof prototype.action)} options={actions.map((action) => ({ value: action.id, label: optionLabel(action) }))} />
    {:else}
      <nav class="list" aria-label="Actions on this run">
        {#each available as action (action.id)}
          {@render row(action)}
        {/each}
        {#if unavailable.length}
          <Text variant="caption" as="p" class="unavailable-heading">{unavailableHeading}</Text>
          {#each unavailable as action (action.id)}
            {@render row(action)}
          {/each}
        {/if}
      </nav>
    {/if}

    <section class="panel" aria-labelledby="action-title">
      <header class="panel-head">
        <Text variant="h3" as="h2" id="action-title">{panelTitle}</Text>
        <Text variant="caption" as="p">{panelDescription}.</Text>
      </header>

      {#if chosen.id !== 'export'}
        <CapabilityReason bind:kind={() => kindOfOperation(panelOperation), (next) => (override = { operation: panelOperation, kind: next })} operation={panelOperation} viaPlan={throughPlan.has(chosen.id)} consequence={chosen.id === 'pause' && paused ? 'The run stays paused.' : undefined} selectable inNotes />
      {/if}

      {#if chosenHeld}
        <!-- The reason above is the whole panel: nothing here would be sent. A command that just ran keeps its steps. -->
        {#if chosen.id === 'pause' && command !== null}
          <div class="step">
            <Text variant="h4" as="h3">{command.verb === 'pause' ? 'The pause you sent' : 'The resume you sent'}</Text>
            {@render commandProgress()}
          </div>
        {/if}
      {:else if chosen.id === 'reset'}
        <div class="step">
          <Text variant="h4" as="h3">Start again after</Text>
          {#if points.length}
            <ChoiceGrid variant="card" columns="responsive" minColumnWidth="13rem" ariaLabel="Reset point" bind:value={eventId}>
              {#each points as item (item.event.id)}
                <ChoiceGrid.Item value={String(item.event.id)} description={around(item.previous, item.next)}>#{item.event.id} {item.event.type}</ChoiceGrid.Item>
              {/each}
            </ChoiceGrid>
          {:else}
            <Text variant="caption" as="p">No reset point on the first page of this history.</Text>
          {/if}
          {#if hasMorePoints}<div class="flush"><Button variant="ghost" size="sm" label="Load later reset points" onclick={() => (loadedPages += 1)} /></div>{/if}
          <form class="lookup" onsubmit={(event) => { event.preventDefault(); checkEvent(); }}>
            <FormField id="reset-event" label="Or check an Event ID" error={lookupResult && !lookupResult.ok ? lookupResult.text : undefined}>
              <Input id="reset-event" bind:value={lookup} placeholder="5" oninput={() => (lookupResult = null)}>
                {#snippet trailing()}<Button type="submit" variant="ghost" size="sm" label="Check event" />{/snippet}
              </Input>
            </FormField>
          </form>
          {#if lookupResult?.ok}<Text variant="caption" as="p">{lookupResult.text}</Text>{/if}
        </div>
        {#if point && effects}
          <div class="step">
            <Text variant="h4" as="h3">What the reset does</Text>
            <dl class="effects">
              <div><dt>Keeps</dt><dd><strong>{effects.kept}</strong> of {events.length} events</dd></div>
              <div><dt>Runs again</dt><dd class="badges">{#each effects.rerun as work (work.name + work.from)}<Badge size="sm">{work.kind === 'child' ? 'Child workflow' : work.kind === 'timer' ? 'Timer' : 'Activity'} <code>{work.name}</code></Badge>{:else}<span class="muted">Nothing</span>{/each}</dd></div>
              <div><dt>This run</dt><dd>{#if closed}<Badge size="sm">Left as it is</Badge>{:else}<Badge size="sm" variant="warning">Terminated by the reset</Badge>{/if}</dd></div>
            </dl>
          </div>
          <div><ReviewOpener variant="primary" size="md" label="Prepare a reset plan" active={reviewing === 'reset'} activeLabel="Reset plan under review" onclick={() => (reviewing = 'reset')} /></div>
        {/if}
        {#if reviewing === 'reset' && point}
          {#key eventId}
            <PlanReview prepare={resetPlan} onclose={() => (reviewing = null)}>
              {#snippet afterApply()}
                <Link href={runHref({ workflowId: sample.workflowId, runId: resetRunId })}>Open the new run <code>…{resetRunId.slice(-6)}</code></Link>
                {@render journalLink()}
              {/snippet}
            </PlanReview>
          {/key}
        {/if}
      {:else if chosen.id === 'version'}
        {#if closed}
          <Text>A closed run's version cannot change.</Text>
        {:else}
          <div class="now">
            <Text variant="caption" as="span">Now on</Text>
            <Link href={href('deployments')}><Badge size="sm" monospace>orders</Badge></Link>
            <Badge size="sm" monospace>{version.buildId}</Badge>
            <Badge size="sm" variant="info">{version.behavior}</Badge>
            <Badge size="sm" variant={version.override.type === 'none' ? 'neutral' : 'accent'}>{overrideText}</Badge>
          </div>
          <div class="step">
            <Text variant="h4" as="h3">Change it to</Text>
            <ChoiceGrid variant="card" columns={cardColumns} ariaLabel="Version override" bind:value={overrideType}>
              <ChoiceGrid.Item value="one-time" description="Run the next workflow task on a build, then follow its own behavior again">Move once to a build</ChoiceGrid.Item>
              <ChoiceGrid.Item value="pinned" description="Stay on one build until it closes, whatever the deployment routes">Pin to a build</ChoiceGrid.Item>
              <ChoiceGrid.Item value="auto-upgrade" description="Follow whichever build is current, on every workflow task">Upgrade automatically</ChoiceGrid.Item>
              <ChoiceGrid.Item value="clear" description={version.override.type === 'none' ? 'No override is set' : 'Go back to the behavior the worker declared'} disabled={version.override.type === 'none'}>Clear the override</ChoiceGrid.Item>
            </ChoiceGrid>
          </div>
          {#if needsBuild}
            <div class="step">
              <Text variant="h4" as="h3">Build</Text>
              <ChoiceGrid variant="card" columns="responsive" minColumnWidth="11rem" ariaLabel="Build" bind:value={overrideBuild}>
                {#each builds as item (item.build)}
                  <ChoiceGrid.Item value={item.build} description={`${item.status}, ${workersOn(item.build) ? `${workersOn(item.build)} worker polling` : 'no workers polling'}`}>
                    <code>{item.build}</code>
                  </ChoiceGrid.Item>
                {/each}
              </ChoiceGrid>
            </div>
          {/if}
          <!-- The preview and its caution give way to the progress in the same place, so nothing moves down. -->
          {#if versionStage < 0}
            <div class="step">
              <Text variant="h4" as="h3">What changes</Text>
              <div class="before-after">
                <div class="side"><Text variant="caption" as="span">Next workflow task now</Text><Badge size="md" monospace>{version.buildId}</Badge></div>
                <span class="arrow" aria-hidden="true">→</span>
                <div class="side"><Text variant="caption" as="span">After this change</Text><Badge size="md" monospace variant={changesBuild ? 'accent' : 'neutral'}>{preview.next}</Badge></div>
              </div>
              <Text>{preview.after}</Text>
            </div>
            {#if changesBuild && !targetPolled}
              <Callout variant="warning" title={`No worker on ${preview.next} is polling`}>
                The run's next workflow task waits in the queue until one picks it up.{overrideType === 'one-time' ? ' A one-time move stays set until then, so Temporal cannot show it cleared yet.' : ''}
              </Callout>
            {:else if changesBuild}
              <Text variant="caption" as="p">Replay the history on <code>{preview.next}</code> first. If the workflow code changed between builds without a patch, the next workflow task fails as nondeterministic.</Text>
            {/if}
            <div><Button variant="primary" label={overrideType === 'clear' ? 'Clear override' : 'Apply override'} disabled={overrideType === 'clear' && version.override.type === 'none'} onclick={applyVersion} /></div>
          {:else}
            <div class="step">
              <Steps steps={versionSteps.map((step, index) => ({ ...step, done: index < versionStage }))} variant="status" orientation="vertical" label="Version change progress" />
              {#if unknownOutcome && versionStage >= 3}{@render unknownBlock('The version change')}{:else}<div class="follow">{@render journalLink()}</div>{/if}
            </div>
          {/if}
        {/if}
      {:else if chosen.id === 'cancel'}
        {#if closed}
          <Text>There is nothing left to cancel.</Text>
        {:else}
          <Text>Cancellation is a request the workflow sees as an error at its next await. Its code can clean up, compensate, or ignore it.{hasWorker ? '' : ' With no worker polling, it is recorded now and acted on once one picks up the workflow task.'}</Text>
          <div><ReviewOpener variant="primary" size="md" label="Review cancellation" active={reviewing === 'cancel'} activeLabel="Cancellation under review" onclick={() => (reviewing = 'cancel')} /></div>
          {#if reviewing === 'cancel'}
            <PlanReview prepare={cancelPlan} onclose={() => (reviewing = null)}>
              {#snippet afterApply()}{@render journalLink()}{/snippet}
            </PlanReview>
          {/if}
        {/if}
      {:else if chosen.id === 'terminate'}
        {#if closed}
          <Text>There is nothing left to terminate.</Text>
        {:else}
          <Text>Terminate closes the run immediately, with or without a worker. The workflow's code gets no chance to clean up, so open activities and child workflows are left to their own timeouts and parent-close policies.</Text>
          <div><ReviewOpener variant="danger" size="md" label="Review termination" active={reviewing === 'terminate'} activeLabel="Termination under review" onclick={() => (reviewing = 'terminate')} /></div>
          {#if reviewing === 'terminate'}
            <PlanReview prepare={terminatePlan} onclose={() => (reviewing = null)}>
              {#snippet afterApply()}{@render journalLink()}{/snippet}
            </PlanReview>
          {/if}
        {/if}
      {:else if chosen.id === 'delete'}
        {#if !closed}
          <Text>Temporal deletes only a closed run. Cancel or terminate it first, or wait for it to finish.</Text>
        {:else}
          <Text>Deleting removes this exact run and its history. Other runs of the same workflow are kept. Export the history first if you may need to replay it.</Text>
          <div><ReviewOpener variant="danger" size="md" label="Review deletion" active={reviewing === 'delete'} activeLabel="Deletion under review" onclick={() => (reviewing = 'delete')} /></div>
          {#if reviewing === 'delete'}
            <PlanReview prepare={deletePlan} onclose={() => (reviewing = null)}>
              {#snippet afterApply()}{@render journalLink()}{/snippet}
            </PlanReview>
          {/if}
        {/if}
      {:else if chosen.id === 'pause'}
        {#if closed}
          <Text>A closed run has no workflow tasks left to hold.</Text>
        {:else}
          <Text>{verb === 'pause' ? "Pausing holds this run's workflow tasks until someone resumes it. The run stays open and keeps its history." : "Resuming lets the workflow tasks that were held run again, as soon as a worker picks them up."}</Text>
          {#if command !== null && command.verb === verb}
            {@render commandProgress()}
          {:else}
            <div><Button variant="primary" label={verb === 'pause' ? 'Pause this run' : 'Resume this run'} onclick={() => sendCommand(verb)} /></div>
            <!-- The command that just changed the run's state keeps its steps, under its own name, below the action that now undoes it. -->
            {#if command !== null}
              <div class="step">
                <Text variant="h4" as="h3">{command.verb === 'pause' ? 'The pause you sent' : 'The resume you sent'}</Text>
                {@render commandProgress()}
              </div>
            {/if}
          {/if}
        {/if}
      {:else}
        <div class="exports">
          {#each [{ kind: 'replay' as const, title: 'For replay', text: 'The full history as JSON, to replay against workflow code in a test or in CI.', label: 'Export for replay' }, { kind: 'redacted' as const, title: 'Redacted timeline', text: 'Event types and timing with every payload removed, safe to attach to an incident.', label: 'Export a redacted timeline' }] as item (item.kind)}
            <div class="export">
              <Text variant="h4" as="h3">{item.title}</Text>
              <Text variant="caption" as="p">{item.text}</Text>
              <div aria-live="polite" class="export-state">
                {#if exporting?.kind === item.kind && exporting.state === 'working'}
                  <InlineLoading status="active" description="Reading the history" />
                {:else}
                  <Button variant="secondary" label={item.label} onclick={() => exportNow(item.kind)} />
                {/if}
                {#if exporting?.kind === item.kind && exporting.state === 'done'}
                  <Text variant="caption" as="p">Saved <code>{exportFile(item.kind).name}</code>, {exportFile(item.kind).size}</Text>
                {:else if exporting?.kind === item.kind && exporting.state === 'failed'}
                  <Text variant="caption" as="p">The history could not be read. <code class="error-code">UNAVAILABLE</code></Text>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  </div>
</RunFrame>

<style>
  .follow { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-5); align-items: baseline; }
  .workspace { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: var(--cinder-space-7); align-items: start; }
  .list { display: grid; gap: var(--cinder-space-1); position: sticky; top: var(--cinder-space-4); }
  /* An action this run or connection does not allow reads quieter; the row still opens, to say why. */
  .list :global(.unavailable .cinder-selectable-row__primary) { color: var(--cinder-text-muted); }
  .list :global(.unavailable-heading) { margin-block-start: var(--cinder-space-3); padding-inline: var(--cinder-space-3); }
  .panel { display: grid; gap: var(--cinder-space-5); min-inline-size: 0; }
  .panel-head { display: grid; gap: var(--cinder-space-1); }
  .step { display: grid; gap: var(--cinder-space-3); }
  .lookup { max-inline-size: 20rem; }
  /* The button inside the field is a 44px target on a touch screen, so the field is as tall as it. */
  @media (pointer: coarse) { .lookup :global(.cinder-button) { min-block-size: 44px; } }
  /* A ghost button's text starts at its padding; this puts that text on the content's own edge. */
  .flush { margin-inline-start: calc(-1 * var(--cinder-space-3)); }
  .now, .badges { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .effects { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: var(--cinder-space-4); }
  .effects div { display: grid; gap: var(--cinder-space-1); align-content: start; }
  .effects dt { color: var(--cinder-text-muted); font-size: 0.85em; }
  .effects dd { margin: 0; }
  .before-after { display: flex; flex-wrap: wrap; gap: var(--cinder-space-4); align-items: end; }
  .side { display: grid; gap: var(--cinder-space-1); justify-items: start; }
  .arrow { font-size: 1.25em; color: var(--cinder-text-muted); padding-block-end: 2px; }
  .exports { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--cinder-space-6); }
  .export, .export-state { display: grid; gap: var(--cinder-space-2); align-content: start; justify-items: start; }
  code { font-family: var(--cinder-font-mono); }
  .muted { color: var(--cinder-text-muted); }
  @media (max-width: 699px) {
    .workspace { grid-template-columns: minmax(0, 1fr); gap: var(--cinder-space-5); }
  }
</style>

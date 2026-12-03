<script lang="ts">
  // One composer for every source of handlers. The source (the project manifest, a registered
  // contract, the worker's own metadata, or nothing) changes only which handlers are listed and whether
  // their arguments are checked; the kind control, the handler list, the arguments and the result are
  // the same everywhere.
  import { Badge, Button, Callout, DescriptionList, FormField, Input, Link, PayloadInspector, SelectableRow, Section, Segment, SegmentedControl, Select, Steps, Text, Textarea } from '@lostgradient/cinder';
  import ExampleControls from '../components/example-controls.svelte';
  import RunFrame from '../components/run-frame.svelte';
  import WorkerPresence from '../components/worker-presence.svelte';
  import { pollers, runs } from '../sample';
  import { href } from '../links';
  import { checkField, manifest, metadataHandlers, metadataRejection, type StartField } from '../sample-observations';
  import { deepLink, prototype } from '../state.svelte';
  import { digestNote, hostEnables, repeatExamples, repeatFromLink } from '../sample-operator';

  const sample = $derived(runs[prototype.runId]);
  const isOrder = $derived(prototype.runId === 'pop-ord-003');
  const declared = manifest.workflows[0];

  type Source = 'manifest' | 'registered' | 'metadata' | 'rejected' | 'none';
  type Kind = 'query' | 'signal' | 'update';
  let chosen = $state<Source | ''>((['manifest', 'registered', 'metadata', 'rejected', 'none'] as string[]).includes(deepLink.parameters.source ?? '') ? (deepLink.parameters.source as Source) : '');
  const source = $derived<Source>(chosen || (isOrder ? 'manifest' : 'metadata'));
  const typed = $derived(source === 'manifest' || source === 'registered');
  const sourceOptions = $derived(
    isOrder
      ? [
          { value: 'manifest', label: 'The project manifest' },
          { value: 'registered', label: 'A registered contract' },
          { value: 'metadata', label: 'Worker metadata only' },
          { value: 'rejected', label: 'Worker metadata, rejected' },
          { value: 'none', label: 'Nothing declared here' },
        ]
      : [
          { value: 'metadata', label: 'Worker metadata only' },
          { value: 'rejected', label: 'Worker metadata, rejected' },
          { value: 'none', label: 'Nothing declared here' },
        ],
  );
  const scenario = $derived(prototype.scenario);
  const hasWorker = $derived(scenario !== 'open-no-worker');
  const closed = $derived(scenario === 'closed');
  const metadataReadable = $derived(hasWorker && source === 'metadata');

  // A closed run answers only a Query, so that is where it opens, unless the address names another kind: then that stays, with its reason.
  let kind = $state<Kind>(deepLink.parameters.kind === 'update' ? 'update' : deepLink.parameters.kind === 'query' ? 'query' : deepLink.parameters.kind === 'signal' ? 'signal' : prototype.scenario === 'closed' ? 'query' : 'signal');
  let handlerName = $state('');
  let freeName = $state('');
  let fieldValue = $state('');
  let fieldError = $state<string | undefined>(undefined);
  let nameError = $state<string | undefined>(undefined);
  let form = $state<'form' | 'raw'>('form');
  let rawText = $state('[]');
  let rawError = $state<string | undefined>(undefined);
  let updateId = $state(deepLink.parameters.updateid ?? '');
  let updateError = $state<string | undefined>(undefined);
  let repeat = $state(repeatFromLink(deepLink.parameters.repeat));
  type Result = { type: 'query'; name: string } | { type: 'pipeline'; skipped: boolean } | { type: 'refusal'; reason: 'reconcile' | 'conflict' } | null;
  let result = $state<Result>(null);
  let stage = $state(0);
  let inspected = $state(false);
  let reconciled = $state(false);
  // Switching run state or source starts the composer over.
  let settled = false;
  $effect(() => {
    void scenario;
    void source;
    void prototype.runId;
    // A run that closes while the composer is open moves it to the one thing a closed run answers.
    if (settled && scenario === 'closed') kind = 'query';
    settled = true;
    if (!isOrder && (chosen === 'manifest' || chosen === 'registered')) chosen = '';
    result = null;
    stage = 0;
    form = 'form';
    fieldError = rawError = nameError = undefined;
  });

  const listed = $derived.by(() => {
    if (typed) return declared.messages.map((message) => ({ kind: message.kind as Kind, name: message.name, description: message.description, field: 'field' in message ? (message.field as StartField) : undefined }));
    if (metadataReadable) return metadataHandlers(prototype.runId).map((item) => ({ kind: item.kind as Kind, name: item.name, description: item.description, field: undefined as StartField | undefined }));
    return [];
  });
  // A source that lists handlers is chosen from; one that lists none takes the handler's name.
  const byName = $derived(!typed && !metadataReadable);
  const ofKind = $derived(listed.filter((item) => item.kind === kind));
  const handler = $derived(ofKind.find((item) => item.name === handlerName) ?? ofKind[0]);
  const name = $derived(byName ? freeName.trim() : (handler?.name ?? ''));
  const checked = $derived(typed && form === 'form');
  const canSend = $derived(kind === 'query' ? true : !closed);
  const verb = $derived(kind === 'query' ? 'Run query' : kind === 'signal' ? 'Send signal' : 'Send update');

  const fieldMessage = (field: StartField, value: string) => {
    const problem = checkField(field, value);
    if (!problem) return undefined;
    return problem.includes('must match') ? 'Use 3 to 32 lowercase letters or dashes, starting with a letter.' : problem.startsWith(field.name) ? `Enter ${field.label.toLowerCase()}.` : problem;
  };
  function parseArguments(text: string): string | undefined {
    try {
      if (!Array.isArray(JSON.parse(text))) return 'Arguments are a JSON array, such as ["dana"]';
    } catch {
      return 'That is not valid JSON';
    }
    return undefined;
  }
  function run() {
    stage = 1;
    setTimeout(() => (stage = 3), 500);
    setTimeout(() => (stage = 4), 1200);
  }
  function generateId() {
    updateId = `upd-${Math.random().toString(36).slice(2, 8)}`;
    updateError = undefined;
  }
  function send() {
    fieldError = rawError = nameError = updateError = undefined;
    inspected = reconciled = false;
    if (!name) {
      nameError = 'Enter the name of the handler';
      return;
    }
    if (kind === 'update' && !updateId.trim()) {
      updateError = 'Update ID required';
      return;
    }
    if (checked && handler?.field) {
      fieldError = fieldMessage(handler.field, fieldValue);
      if (fieldError) return;
    } else if (!checked && kind !== 'query' && (typed || !byName || true)) {
      rawError = parseArguments(rawText);
      if (rawError) return;
    }
    if (kind === 'update' && (repeat === 'accepted' || repeat === 'prepared' || repeat === 'conflict')) {
      result = { type: 'refusal', reason: repeat === 'conflict' ? 'conflict' : 'reconcile' };
      return;
    }
    if (kind === 'query') {
      result = { type: 'query', name };
      return;
    }
    result = { type: 'pipeline', skipped: typed && form === 'raw' };
    run();
  }
  const receiptsHere = $derived(repeat !== 'not-configured');
  const preflight = $derived(
    result?.type === 'pipeline' && result.skipped
      ? 'Validation skipped: sent as raw JSON with encoding wire'
      : typed
        ? `${kind === 'signal' ? 'Signal' : 'Update'} allowed, arguments matched the ${source === 'manifest' ? 'manifest' : 'contract'}`
        : source === 'metadata' && metadataReadable
          ? 'Name found in Worker metadata; arguments not checked'
          : 'Not checked: no contract or metadata names this handler',
  );
  const pipeline = $derived([
    { id: 'preflight', label: 'Preflight', description: preflight },
    { id: 'dispatch', label: 'Dispatched', description: kind === 'update' ? (receiptsHere ? 'With request ID r-7f3a, after the host journaled the Update ID' : 'With request ID r-7f3a. This host keeps no receipt, so only this app records it') : 'With request ID r-7f3a' },
    { id: 'accepted', label: 'Accepted by the server', ...(kind === 'update' && receiptsHere && { description: 'The host then marked its receipt accepted' }) },
    hasWorker
      ? { id: 'verify', label: 'Seen in history', description: 'The workflow was signaled, and a worker picked up the workflow task' }
      : { id: 'verify', label: 'Recorded in history', description: 'No worker is polling, so the workflow has not reacted yet' },
  ]);
  const signature = $derived(handler ? `${handler.name}(${handler.field ? `${handler.field.name}: ${handler.field.type === 'number' ? 'number' : 'string'}` : ''})` : '');
  const answer = $derived(result?.type === 'query' && result.name === 'status' ? { status: 'fulfilled', decision: 'approved by dana' } : { progress: 0.6 });
  const refusalReceipt = $derived([
    { term: 'State', definition: repeat === 'prepared' ? 'Prepared, not yet accepted' : 'Accepted' },
    { term: 'Recorded', definition: 'Before the write was sent' },
    { term: 'Digest', definition: { type: 'code', value: 'sha256:9f3c…41e0' } },
  ]);
  const sourceLine = $derived(
    source === 'manifest' ? 'Arguments are checked against it before anything is sent.' : source === 'registered' ? 'A contract registered for the order workflow type; arguments are checked before anything is sent.' : '',
  );
</script>

<RunFrame tab="run-messages">
  <ExampleControls>
    <Select id="message-source" label="Where the forms come from" size="sm" value={source} onValueChange={(next: string) => (chosen = next as Source)} options={sourceOptions} />
    {#if kind === 'update'}
      <Select id="receipt-repeat" size="sm" label="What the receipt store holds for this Update" value={repeat} onValueChange={(next: string) => { repeat = repeatFromLink(next); result = null; }} options={repeatExamples} />
    {/if}
  </ExampleControls>

  <div class="intro">
    <WorkerPresence />
    <div class="source">
      {#if typed}
        <Badge size="sm" variant="accent">{source === 'manifest' ? 'Project manifest' : 'Registered contract'}</Badge>
        {#if source === 'manifest'}<code>{manifest.source}</code><Badge size="sm" monospace>{manifest.revision}</Badge>{/if}
      {:else if source === 'metadata'}
        <Badge size="sm" variant="accent">Worker metadata</Badge>
        <Text variant="caption" as="span">{hasWorker ? `Answered by build ${pollers[0].build}. It carries no argument schema, so nothing is checked before sending.` : 'Only a worker can answer the metadata Query, and none is polling.'}</Text>
      {:else if source === 'rejected'}
        <Badge size="sm" variant="warning">Metadata rejected</Badge>
        <Text variant="caption" as="span">{metadataRejection.message}. Type the handler's name; arguments are not checked.</Text>
      {:else}
        <Badge size="sm">Nothing declared</Badge>
        <Text variant="caption" as="span">No manifest or contract names this workflow's handlers. Arguments are sent as raw JSON, unchecked.</Text>
      {/if}
      {#if sourceLine}<Text variant="caption" as="span">{sourceLine}</Text>{/if}
    </div>
  </div>

  <Section title="Send to this run" level={2}>
    <div class="composer">
      <SegmentedControl id="message-kind" label="Kind of message" labelVisible={false} bind:value={kind} onValueChange={() => { result = null; handlerName = ''; }}>
        <Segment value="query">Query</Segment>
        <Segment value="signal">Signal</Segment>
        <Segment value="update">Update</Segment>
      </SegmentedControl>

      {#if byName}
        <FormField id="free-name" label="Handler name" error={nameError}>
          <Input id="free-name" bind:value={freeName} placeholder="nudge" oninput={() => (nameError = undefined)} />
        </FormField>
      {:else if ofKind.length}
        <nav class="handlers" aria-label={`${kind} handlers`}>
          {#each ofKind as item (item.name)}
            <SelectableRow selected={item.name === handler?.name} selectedState="current" onclick={() => { handlerName = item.name; result = null; fieldError = undefined; }} density="condensed">
              {#snippet title()}<code>{item.name}</code>{/snippet}
              {#snippet description()}{item.description ?? ''}{/snippet}
            </SelectableRow>
          {/each}
        </nav>
      {:else}
        <Text>{typed ? `This contract registers no ${kind === 'update' ? 'updates' : `${kind}s`}.` : `The worker's metadata lists no ${kind === 'update' ? 'updates' : `${kind}s`}.`}</Text>
      {/if}

      {#if byName || ofKind.length}
        {#if typed && kind !== 'query'}
          <SegmentedControl id="argument-form" size="sm" label="Arguments as" labelVisible={false} bind:value={form}>
            <Segment value="form">Form</Segment>
            <Segment value="raw">Raw JSON</Segment>
          </SegmentedControl>
        {/if}

        <form class="args" onsubmit={(event) => { event.preventDefault(); send(); }}>
          {#if signature && typed}<code class="signature">{signature}</code>{/if}
          {#if checked && handler?.field}
            <FormField id="field" label={handler.field.label} description={`Such as ${handler.field.example}`} error={fieldError}>
              <Input id="field" bind:value={fieldValue} placeholder={handler.field.example} oninput={() => (fieldError = undefined)} />
            </FormField>
          {:else if checked}
            <Text variant="caption">Takes no arguments.</Text>
          {:else if kind !== 'query'}
            <Textarea id="arguments" label="Arguments as a JSON array" variant="code" rows={3} bind:value={rawText} error={rawError} />
            {#if typed}<Text variant="caption">Sent as written, with encoding wire. The workflow may fail on it.</Text>{/if}
          {/if}

          {#if kind === 'update'}
            <FormField id="update-id" label="Update ID" description={receiptsHere ? 'The host journals this ID with the exact Run before sending.' : undefined} error={updateError}>
              <Input id="update-id" bind:value={updateId} placeholder="amend-9" oninput={() => (updateError = undefined)}>
                {#snippet trailing()}<Button variant="ghost" size="sm" label="Generate an ID" onclick={generateId} />{/snippet}
              </Input>
            </FormField>
          {/if}
          <div class="send">
            <Button type="submit" variant="primary" label={verb} disabled={!canSend} />
            {#if !canSend}
              <Text variant="caption" as="span">The server refuses {kind === 'update' ? 'Updates' : 'Signals'} once a run is closed.</Text>
              <Button variant="secondary" size="sm" label="Use a Query" onclick={() => { kind = 'query'; handlerName = ''; result = null; }} />
            {/if}
          </div>
        </form>
      {/if}

      {#if result}
        <div class="result" aria-live="polite">
          <Text variant="h3" as="h3">Result</Text>
          {#if result.type === 'query'}
            <PayloadInspector value={answer} label="Answer" initialDepth={2} />
            <Text variant="caption" as="span">Answered by <Link href={href('workers', { worker: 'worker@lab-1' })}><code>{pollers[0].identity}</code></Link> on build <code>{pollers[0].build}</code>, just now. Queries leave no event in the history.</Text>
          {:else if result.type === 'refusal'}
            <Callout variant="warning" title={result.reason === 'conflict' ? 'This Update ID is bound to different input' : 'This Update was already sent'}>
              {result.reason === 'conflict' ? 'Nothing was sent. The ID cannot be reused with this input.' : 'Nothing was sent again. Check what Temporal shows before retrying.'}
              <code class="error-code">{result.reason === 'conflict' ? 'CONFLICT' : 'UNKNOWN_OUTCOME'}</code>
            </Callout>
            <Text variant="caption" as="p">Update <code>{updateId}</code> on run <code>…{sample.runId.slice(-6)}</code></Text>
            <div class="row">
              <Button variant="secondary" size="sm" label="Inspect the local receipt" onclick={() => (inspected = !inspected)} />
              <Button variant="secondary" size="sm" label="Check what Temporal shows" onclick={() => (reconciled = !reconciled)} />
            </div>
            {#if inspected}
              <DescriptionList items={refusalReceipt} stack />
              <Text variant="caption" as="p">{digestNote} A receipt store belongs to one principal on one connection, so another caller's writes are not in it.</Text>
            {/if}
            {#if reconciled}
              <DescriptionList items={[{ term: 'Temporal shows', definition: repeat === 'prepared' ? 'No such Update on this run yet' : 'The Update completed' }, { term: 'Meaning', definition: repeat === 'prepared' ? 'Fits a write that never arrived, and one still in flight' : 'Does not prove the earlier request caused it' }]} stack />
            {/if}
          {:else}
            <Steps steps={pipeline.map((step, index) => ({ ...step, done: index < stage }))} variant="status" orientation="vertical" label="Message progress" />
            {#if kind === 'update' && !receiptsHere}<Text variant="caption" as="p">Receipts are not configured here. {hostEnables('workflow.update')}</Text>{/if}
            <Link href={href('command-journal')}>See it in the command journal</Link>
          {/if}
        </div>
      {/if}
    </div>
  </Section>
</RunFrame>

<style>
  .intro { display: grid; gap: var(--cinder-space-3); }
  .source { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-3); align-items: center; }
  .composer { display: grid; gap: var(--cinder-space-4); max-inline-size: 36rem; justify-items: start; }
  .composer > :global(*) { max-inline-size: 100%; }
  .handlers, .args, .result { display: grid; gap: var(--cinder-space-3); inline-size: 100%; }
  .handlers { gap: var(--cinder-space-1); }
  .result { padding-block-start: var(--cinder-space-2); }
  .send { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-4); align-items: center; }
  .row { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  .signature { font-size: 0.9em; color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
</style>

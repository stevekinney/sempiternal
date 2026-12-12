<script lang="ts">
  // The Start workflow form. With an application manifest the host declares the workflow types, the
  // task queues each may run on and the start arguments, so the form is typed and checked before
  // anything is sent. Without one it asks for plain inputs and checks nothing. A start the form
  // rejects sends no request at all.
  import {
    Button,
    Callout,
    FormField,
    Input,
    Link,
    Modal,
    Select,
    Text,
    Textarea,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import { TemporalOperationError } from 'sempiternal-web';
  import StateGate from '../../../components/state-gate.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../../resources/read-operation.svelte.js';
  import {
    describeApplication,
    startWorkflow,
    type DeclaredWorkflow,
  } from '../operations.js';
  import {
    argumentsProblem,
    checkFields,
    newIdentity,
    startFields,
    type StartSummary,
    wireArguments,
  } from '../lib/start-form.js';

  let {
    open = $bindable(false),
    commands,
    onstarted,
  }: {
    open: boolean;
    commands: ReturnType<typeof createCommandOperation>;
    onstarted: (summary: StartSummary) => void;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;

  const application = createReadOperation({
    operation: describeApplication,
    transport,
    scope,
    readInput: () => ({ namespace: scope().namespace ?? '' }),
  });
  $effect(() => application.activate());

  const declared = $derived(application.result?.data.workflows ?? []);
  const manifest = $derived(declared.length > 0);
  // The host has no manifest when it does not install `application.describe`, which the gateway
  // answers with INVALID_INPUT, or when the manifest declares nothing for this namespace. Any other
  // failure to read it is said out loud, because the form is then unchecked for a reason the
  // person did not choose.
  const noManifestCodes = ['INVALID_INPUT', 'UNSUPPORTED', 'NOT_FOUND'];
  const manifestError = $derived(application.initialError);
  const unreadable = $derived(
    manifestError !== undefined &&
      !noManifestCodes.includes(manifestError.code),
  );
  const waiting = $derived(
    application.result === undefined && manifestError === undefined,
  );

  let workflowType = $state('');
  let taskQueue = $state('');
  let workflowId = $state('');
  let texts = $state<Record<string, string>>({});
  let errors = $state<Record<string, string>>({});
  let rawOpen = $state(false);
  let rawText = $state('[]');
  let rawError = $state<string | undefined>(undefined);
  let plainType = $state('');
  let plainQueue = $state('');
  let plainInput = $state('[]');
  let plainErrors = $state<Record<string, string>>({});
  let sending = $state(false);
  let failure = $state<
    | { code: string; message: string; outcome: string; unknown: boolean }
    | undefined
  >();

  const chosen = $derived<DeclaredWorkflow | undefined>(
    declared.find((item) => item.workflowType === workflowType) ?? declared[0],
  );
  // The first declared type and its first queue are chosen until a person chooses another.
  $effect(() => {
    if (chosen === undefined) return;
    if (workflowType !== chosen.workflowType)
      workflowType = chosen.workflowType;
    if (!chosen.taskQueues.includes(taskQueue))
      taskQueue = chosen.taskQueues[0] ?? '';
  });
  const fields = $derived(
    chosen === undefined ? undefined : startFields(chosen.startSchema),
  );

  function chooseType(next: string) {
    workflowType = next;
    const found = declared.find((item) => item.workflowType === next);
    if (found !== undefined && !found.taskQueues.includes(taskQueue))
      taskQueue = found.taskQueues[0] ?? '';
    texts = {};
    errors = {};
    // A start whose outcome is unknown may have started a workflow: choosing another type does not
    // settle it, so its warning and the hold on Start stay.
    if (!failure?.unknown) failure = undefined;
  }

  function reset() {
    texts = {};
    errors = {};
    plainErrors = {};
    rawError = undefined;
    rawOpen = false;
    // Closing and reopening the dialog does not settle a start whose outcome is unknown either: the
    // hold stays until the page is read again.
    if (!failure?.unknown) failure = undefined;
    workflowId = '';
    plainType = '';
    plainQueue = '';
    plainInput = '[]';
    rawText = '[]';
  }
  $effect(() => {
    if (!open && !untrack(() => sending)) untrack(reset);
  });

  const links = $derived(host().links);
  const journalHref = $derived(
    resolveLink(links, 'command-journal', {
      connectionId: scope().connectionId,
    }),
  );

  async function send(summary: StartSummary, argumentsInput: unknown) {
    const identity = newIdentity(summary.workflowType);
    const id =
      summary.workflowId.trim() === ''
        ? identity.workflowId
        : summary.workflowId.trim();
    sending = true;
    failure = undefined;
    try {
      await commands.run(
        startWorkflow,
        {
          namespace: scope().namespace ?? '',
          workflowId: id,
          workflowType: summary.workflowType,
          taskQueue: summary.taskQueue,
          requestId: identity.requestId,
          arguments: argumentsInput as never,
        },
        {
          kind: 'workflow-chain',
          connectionId: scope().connectionId,
          namespace: scope().namespace ?? '',
          workflowId: id,
        },
        undefined,
        'Start workflow',
      );
      open = false;
      onstarted({ ...summary, workflowId: id });
    } catch (error) {
      if (error instanceof TemporalOperationError)
        failure = {
          code: error.detail.code,
          message: error.detail.message,
          outcome: error.detail.outcome ?? 'unknown',
          unknown: error.detail.code === 'UNKNOWN_OUTCOME',
        };
      else
        failure = {
          code: 'INTERNAL',
          message: 'The request could not be completed.',
          outcome: 'not-dispatched',
          unknown: false,
        };
    } finally {
      sending = false;
    }
  }

  async function submit() {
    if (sending || failure?.unknown) return;
    if (!manifest) {
      const next: Record<string, string> = {};
      if (plainType.trim() === '') next.type = 'Enter the workflow type';
      if (plainQueue.trim() === '') next.queue = 'Enter the task queue';
      const bad = argumentsProblem(plainInput);
      if (bad !== undefined) next.input = bad;
      plainErrors = next;
      if (Object.keys(next).length > 0) return;
      await send(
        {
          workflowType: plainType.trim(),
          taskQueue: plainQueue.trim(),
          workflowId,
          checked: 'plain',
        },
        {
          encoding: 'application',
          values: JSON.parse(plainInput) as unknown[],
        },
      );
      return;
    }
    if (chosen === undefined) return;
    if (rawOpen || fields === undefined) {
      rawError = argumentsProblem(rawText);
      if (rawError !== undefined) return;
      await send(
        { workflowType, taskQueue, workflowId, checked: 'raw' },
        wireArguments(rawText),
      );
      return;
    }
    const checked = checkFields(fields, texts);
    if (!checked.ok) {
      errors = checked.problems;
      return;
    }
    errors = {};
    await send(
      { workflowType, taskQueue, workflowId, checked: 'manifest' },
      { encoding: 'application', values: checked.values },
    );
  }

  const typeOptions = $derived(
    declared.map((item) => ({
      value: item.workflowType,
      label: item.workflowType,
    })),
  );
  const queueOptions = $derived(
    (chosen?.taskQueues ?? []).map((item) => ({
      value: item,
      label: item,
    })),
  );
  const booleanOptions = [
    { value: '', label: 'Not set' },
    { value: 'true', label: 'true' },
    { value: 'false', label: 'false' },
  ];
</script>

<Modal
  bind:open
  title="Start a workflow"
  description={manifest && application.result !== undefined
    ? `Types, task queues and arguments come from the project manifest, revision ${application.result.data.revision}.`
    : 'No manifest is configured, so nothing here is checked before it is sent.'}
>
  <form
    class="form"
    id="start-form"
    onsubmit={(event) => {
      event.preventDefault();
      void submit();
    }}
  >
    {#if waiting}
      <StateGate
        state="loading"
        noun="the project manifest"
        shape={{ kind: 'blocks', blocks: [{ height: [64, 64], lines: 2 }] }}
      />
    {:else if unreadable && manifestError}
      <Callout variant="warning" title="The project manifest could not be read">
        <ErrorMessage message={manifestError.message} code={manifestError.code}>
          Nothing here is checked before it is sent.
        </ErrorMessage>
      </Callout>
    {/if}
    {#if manifest && chosen}
      <Select
        id="start-type"
        label="Workflow type"
        description={chosen.description}
        value={workflowType}
        onValueChange={chooseType}
        options={typeOptions}
      />
      <Select
        id="start-queue"
        label="Task queue"
        description={chosen.taskQueues.length > 1
          ? 'Only the queues this type is declared on'
          : 'The one queue this type is declared on'}
        bind:value={taskQueue}
        options={queueOptions}
      />
      <FormField
        id="start-workflow-id"
        label="Workflow ID"
        optional
        description="Leave it empty and one is generated from the type"
      >
        <Input id="start-workflow-id" variant="code" bind:value={workflowId} />
      </FormField>
      {#if !rawOpen && fields !== undefined}
        {#each fields as field (workflowType + field.name)}
          <FormField
            id={`start-${field.name}`}
            label={field.label}
            optional={!field.required}
            error={errors[field.name]}
            description={field.description ??
              // The rule is said once: the error names the pattern when the value breaks it.
              (field.pattern && !errors[field.name]
                ? `Matches ${field.pattern}`
                : undefined)}
          >
            {#if field.kind === 'boolean'}
              <Select
                id={`start-${field.name}`}
                value={texts[field.name] ?? ''}
                onValueChange={(next: string) => {
                  texts[field.name] = next;
                  errors = { ...errors, [field.name]: '' };
                }}
                options={booleanOptions}
              />
            {:else if field.kind === 'choice'}
              <Select
                id={`start-${field.name}`}
                value={texts[field.name] ?? ''}
                onValueChange={(next: string) => {
                  texts[field.name] = next;
                  errors = { ...errors, [field.name]: '' };
                }}
                options={[
                  { value: '', label: 'Not set' },
                  ...(field.choices ?? []).map((choice) => ({
                    value: choice,
                    label: choice,
                  })),
                ]}
              />
            {:else}
              <Input
                id={`start-${field.name}`}
                value={texts[field.name] ?? ''}
                placeholder={field.example}
                oninput={(event: Event) => {
                  texts[field.name] = (
                    event.currentTarget as HTMLInputElement
                  ).value;
                  errors = { ...errors, [field.name]: '' };
                }}
              />
            {/if}
          </FormField>
        {/each}
      {/if}
      {#if rawOpen || fields === undefined}
        <Callout variant="warning" title="Nothing is checked">
          The arguments go exactly as written, as wire payloads. The workflow
          type and task queue above are still checked against the manifest.
        </Callout>
        <Textarea
          id="start-raw"
          label="Arguments as a JSON array"
          variant="code"
          rows={3}
          bind:value={rawText}
          error={rawError}
        />
        {#if fields !== undefined}
          <div>
            <Button
              variant="ghost"
              size="sm"
              label="Go back to the checked form"
              onclick={() => (rawOpen = false)}
            />
          </div>
        {/if}
      {:else}
        <div>
          <Button
            variant="ghost"
            size="sm"
            label="Start with raw JSON without checking"
            onclick={() => (rawOpen = true)}
          />
        </div>
      {/if}
    {:else if !waiting}
      <FormField id="plain-type" label="Workflow type" error={plainErrors.type}>
        <Input
          id="plain-type"
          variant="code"
          bind:value={plainType}
          placeholder="order"
        />
      </FormField>
      <FormField id="plain-queue" label="Task queue" error={plainErrors.queue}>
        <Input
          id="plain-queue"
          variant="code"
          bind:value={plainQueue}
          placeholder="orders"
        />
      </FormField>
      <FormField
        id="plain-id"
        label="Workflow ID"
        optional
        description="Leave it empty and one is generated from the type"
      >
        <Input id="plain-id" variant="code" bind:value={workflowId} />
      </FormField>
      <Textarea
        id="plain-input"
        label="Arguments as a JSON array"
        variant="code"
        rows={3}
        bind:value={plainInput}
        error={plainErrors.input}
      />
      <Text variant="caption">
        Set <code>applicationManifest</code> in the host's operator module to get
        typed fields and a list of the types and queues your project declares.
      </Text>
    {/if}
    {#if failure}
      <Callout
        variant="warning"
        title={failure.unknown
          ? 'The server may or may not have started this workflow'
          : 'The start was not accepted'}
      >
        <ErrorMessage message={failure.message} code={failure.code}>
          {#if failure.unknown}
            This start is not sent again. What the server shows next does not
            prove that this request caused it.
            {#if journalHref}<Link href={journalHref} underline="always">
                Check the command journal
              </Link>{/if}
          {:else}
            Outcome: {failure.outcome}.
          {/if}
        </ErrorMessage>
      </Callout>
    {/if}
  </form>
  {#snippet footer()}
    <Button variant="ghost" label="Cancel" onclick={() => (open = false)} />
    <Button
      variant="primary"
      label="Start workflow"
      disabled={sending || failure?.unknown === true}
      onclick={() => void submit()}
    />
  {/snippet}
</Modal>

<style>
  /* One column that can shrink: a track sized to its widest content (a checksum, a line of JSON)
     would push the dialog's content past its edge. */
  .form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-4);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* The workflow type and the task queue are identifiers, so they read in monospace like every
     identifier on the page. */
  .form :global(select#start-type),
  .form :global(select#start-queue) {
    font-family: var(--cinder-font-mono);
  }
</style>

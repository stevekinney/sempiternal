<script lang="ts">
  // The Start workflow form. With an application manifest the host declares the workflow types, the
  // task queues each may run on, and the start arguments, so the form is typed and checked before
  // anything is sent. Without one it asks for plain inputs and checks nothing.
  import { Button, Callout, FormField, Input, Modal, Select, Textarea, Toggle, Text } from '@lostgradient/cinder';
  import { checkField, manifest } from '../sample-observations';

  let { open = $bindable(false), onstarted }: { open: boolean; onstarted: (summary: string) => void } = $props();

  let hasManifest = $state(true);
  let workflowType = $state(manifest.workflows[0].workflowType);
  let taskQueue = $state(manifest.workflows[0].taskQueues[0]);
  let workflowId = $state('');
  let values = $state<Record<string, string>>({});
  let errors = $state<Record<string, string>>({});
  let rawOpen = $state(false);
  let rawText = $state('[]');
  let rawError = $state<string | undefined>(undefined);
  let plainType = $state('');
  let plainQueue = $state('');
  let plainInput = $state('[]');
  let plainErrors = $state<Record<string, string>>({});

  const declared = $derived(manifest.workflows.find((item) => item.workflowType === workflowType) ?? manifest.workflows[0]);
  // Changing the type moves the queue to one the type is declared on, and clears the old arguments.
  function chooseType(next: string) {
    workflowType = next;
    const found = manifest.workflows.find((item) => item.workflowType === next);
    if (found && !found.taskQueues.includes(taskQueue)) taskQueue = found.taskQueues[0];
    values = {};
    errors = {};
  }
  function validJson(text: string): string | undefined {
    try {
      return Array.isArray(JSON.parse(text)) ? undefined : 'Arguments are a JSON array, such as ["ord-064"]';
    } catch {
      return 'That is not valid JSON';
    }
  }
  function finish(summary: string) {
    open = false;
    onstarted(summary);
  }
  function submit() {
    if (!hasManifest) {
      const next: Record<string, string> = {};
      if (!plainType.trim()) next.type = 'Enter the workflow type';
      if (!plainQueue.trim()) next.queue = 'Enter the task queue';
      const bad = validJson(plainInput);
      if (bad) next.input = bad;
      plainErrors = next;
      if (!Object.keys(next).length) finish(`${plainType.trim()} on ${plainQueue.trim()}, sent without checking`);
      return;
    }
    if (rawOpen) {
      rawError = validJson(rawText);
      if (!rawError) finish(`${workflowType} on ${taskQueue}, sent as raw JSON without checking`);
      return;
    }
    const next: Record<string, string> = {};
    for (const field of declared.startFields) {
      const problem = checkField(field, values[field.name] ?? '');
      if (problem) next[field.name] = `${problem}. Nothing was sent.`;
    }
    errors = next;
    if (!Object.keys(next).length) finish(`${workflowType} on ${taskQueue}, checked against the manifest`);
  }
  const typeOptions = $derived(manifest.workflows.map((item) => ({ value: item.workflowType, label: item.workflowType })));
  const queueOptions = $derived(declared.taskQueues.map((item) => ({ value: item, label: item })));
</script>

<Modal bind:open title="Start a workflow" description={hasManifest ? `Types, task queues and arguments come from the project manifest, revision ${manifest.revision}.` : 'No manifest is configured, so nothing here is checked before it is sent.'}>
  <form class="form" id="start-form" onsubmit={(event) => { event.preventDefault(); submit(); }}>
    <Toggle id="start-has-manifest" label="Example: the host has an application manifest" bind:checked={hasManifest} />
    {#if hasManifest}
      <Select id="start-type" label="Workflow type" description={declared.description} value={workflowType} onValueChange={chooseType} options={typeOptions} />
      <Select id="start-queue" label="Task queue" description={declared.taskQueues.length > 1 ? 'Only the queues this type is declared on' : 'The one queue this type is declared on'} bind:value={taskQueue} options={queueOptions} />
      <FormField id="start-workflow-id" label="Workflow ID" optional description="Leave it empty and the server generates one">
        <Input id="start-workflow-id" bind:value={workflowId} />
      </FormField>
      {#if !rawOpen}
        {#each declared.startFields as field (workflowType + field.name)}
          <FormField id={`start-${field.name}`} label={field.label} error={errors[field.name]} description={field.pattern ? `Matches ${field.pattern}` : undefined}>
            <Input id={`start-${field.name}`} value={values[field.name] ?? ''} oninput={(event: Event) => { values[field.name] = (event.currentTarget as HTMLInputElement).value; errors = { ...errors, [field.name]: '' }; }} placeholder={field.example} />
          </FormField>
        {/each}
        <div><Button variant="ghost" size="sm" label="Start with raw JSON without checking" onclick={() => (rawOpen = true)} /></div>
      {:else}
        <Callout variant="warning" title="Nothing is checked">The arguments go exactly as written, with encoding wire. The workflow type and task queue above are still checked against the manifest.</Callout>
        <Textarea id="start-raw" label="Arguments as a JSON array" variant="code" rows={3} bind:value={rawText} error={rawError} />
        <div><Button variant="ghost" size="sm" label="Go back to the checked form" onclick={() => (rawOpen = false)} /></div>
      {/if}
    {:else}
      <FormField id="plain-type" label="Workflow type" error={plainErrors.type}><Input id="plain-type" bind:value={plainType} placeholder="order" /></FormField>
      <FormField id="plain-queue" label="Task queue" error={plainErrors.queue}><Input id="plain-queue" bind:value={plainQueue} placeholder="orders" /></FormField>
      <FormField id="plain-id" label="Workflow ID" optional description="Leave it empty and the server generates one"><Input id="plain-id" bind:value={workflowId} /></FormField>
      <Textarea id="plain-input" label="Arguments as a JSON array" variant="code" rows={3} bind:value={plainInput} error={plainErrors.input} />
      <Text variant="caption">Set <code>applicationManifest</code> in the host's operator module to get typed fields and a list of the types and queues your project declares.</Text>
    {/if}
  </form>
  {#snippet footer()}
    <Button variant="ghost" label="Cancel" onclick={() => (open = false)} />
    <Button variant="primary" label="Start workflow" onclick={submit} />
  {/snippet}
</Modal>

<style>
  .form { display: grid; gap: var(--cinder-space-4); }
  code { font-family: var(--cinder-font-mono); }
</style>

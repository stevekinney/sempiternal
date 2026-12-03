<script lang="ts">
  // One composer for every source of handlers. The source changes only which handlers are listed and
  // whether their arguments are checked; the kind control, the handler list, the arguments and the
  // result are the same everywhere. A message the checks refuse sends no request at all.
  import {
    Button,
    FormField,
    Input,
    SelectableRow,
    Section,
    Segment,
    SegmentedControl,
    Select,
    Text,
    Textarea,
  } from '@lostgradient/cinder';
  import type { WorkflowExecution } from 'temporal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import type { Composer } from '../composer.svelte.js';
  import type { MessageKind } from '../lib/handlers.js';
  import Outcome from './outcome.svelte';

  let {
    composer,
    execution,
    workers,
    journalHref,
    historyHref,
    closed,
  }: {
    composer: Composer;
    execution: WorkflowExecution;
    workers: 'polling' | 'none' | 'unknown';
    journalHref: string | undefined;
    historyHref: string | undefined;
    closed: boolean;
  } = $props();

  const kind = $derived(composer.kind);
  const plural = $derived(kind === 'update' ? 'updates' : `${kind}s`);
  const verb = $derived(
    kind === 'query'
      ? 'Run query'
      : kind === 'signal'
        ? 'Send signal'
        : 'Send update',
  );
  const handler = $derived(composer.handler);
  const signature = $derived(
    handler === undefined || !composer.typed || handler.fields === undefined
      ? ''
      : `${handler.name}(${handler.fields
          .map(
            (field) =>
              `${field.label}: ${
                field.kind === 'integer' || field.kind === 'number'
                  ? 'number'
                  : field.kind === 'boolean'
                    ? 'boolean'
                    : field.kind === 'json'
                      ? 'json'
                      : 'string'
              }`,
          )
          .join(', ')})`,
  );
  const booleanOptions = [
    { value: '', label: 'Not set' },
    { value: 'true', label: 'true' },
    { value: 'false', label: 'false' },
  ];
  const held = $derived(composer.heldBack);
  const validation = $derived(composer.validation);
</script>

<Section title="Send to this run" level={2}>
  <div class="composer">
    <SegmentedControl
      id="message-kind"
      class="finger-segments"
      label="Kind of message"
      labelVisible={false}
      value={kind}
      onValueChange={(next: string) => composer.chooseKind(next as MessageKind)}
    >
      <Segment value="query">Query</Segment>
      <Segment value="signal">Signal</Segment>
      <Segment value="update">Update</Segment>
    </SegmentedControl>

    {#if composer.byName}
      <FormField
        id="handler-name"
        label="Handler name"
        error={composer.nameError}
      >
        <Input
          id="handler-name"
          variant="code"
          value={composer.typedName}
          placeholder="nudge"
          oninput={(event: Event) => {
            composer.typedName = (
              event.currentTarget as HTMLInputElement
            ).value;
          }}
        />
      </FormField>
    {:else if composer.ofKind.length > 0}
      <nav class="handlers" aria-label={`${kind} handlers`}>
        {#each composer.ofKind as item (item.name)}
          <!-- A row with nothing to say about its handler passes no description, because Cinder draws an empty one a line tall. -->
          {#if item.description === undefined}
            <SelectableRow
              selected={item.name === handler?.name}
              selectedState="current"
              onclick={() => composer.chooseHandler(item.name)}
            >
              {#snippet title()}<code>{item.name}</code>{/snippet}
            </SelectableRow>
          {:else}
            <SelectableRow
              selected={item.name === handler?.name}
              selectedState="current"
              onclick={() => composer.chooseHandler(item.name)}
            >
              {#snippet title()}<code>{item.name}</code>{/snippet}
              {#snippet description()}{item.description}{/snippet}
            </SelectableRow>
          {/if}
        {/each}
      </nav>
    {:else}
      <Text>
        {composer.typed
          ? `This manifest declares no ${plural} for this workflow.`
          : `The worker's metadata lists no ${plural}.`}
      </Text>
    {/if}

    {#if composer.byName || composer.ofKind.length > 0}
      {#if composer.typed && kind !== 'query' && composer.fields !== undefined}
        <SegmentedControl
          id="argument-form"
          class="finger-segments"
          size="sm"
          label="Arguments as"
          labelVisible={false}
          value={composer.form}
          onValueChange={(next: string) => {
            composer.form = next as 'form' | 'raw';
          }}
        >
          <Segment value="form">Form</Segment>
          <Segment value="raw">Raw JSON</Segment>
        </SegmentedControl>
      {/if}

      <form
        class="args"
        onsubmit={(event) => {
          event.preventDefault();
          void composer.send();
        }}
      >
        {#if signature}<code class="signature">{signature}</code>{/if}
        {#if composer.usesForm && composer.fields !== undefined}
          <!-- A handler that takes nothing reads `name()` above, which is the whole statement. -->
          {#each composer.fields as field (handler?.name + field.name)}
            <FormField
              id={`argument-${field.index}`}
              label={field.label}
              optional={!field.required}
              error={composer.fieldErrors[field.name]}
              description={composer.fieldErrors[field.name]
                ? undefined
                : (field.description ??
                  (field.example !== undefined
                    ? `Such as ${field.example}`
                    : undefined))}
            >
              {#if field.kind === 'boolean'}
                <Select
                  id={`argument-${field.index}`}
                  value={composer.texts[field.name] ?? ''}
                  onValueChange={(next: string) =>
                    composer.setText(field.name, next)}
                  options={booleanOptions}
                />
              {:else if field.kind === 'choice'}
                <Select
                  id={`argument-${field.index}`}
                  value={composer.texts[field.name] ?? ''}
                  onValueChange={(next: string) =>
                    composer.setText(field.name, next)}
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
                  id={`argument-${field.index}`}
                  value={composer.texts[field.name] ?? ''}
                  placeholder={field.example}
                  oninput={(event: Event) =>
                    composer.setText(
                      field.name,
                      (event.currentTarget as HTMLInputElement).value,
                    )}
                />
              {/if}
            </FormField>
          {/each}
        {:else if composer.takesJson}
          <Textarea
            id="arguments"
            label="Arguments as a JSON array"
            variant="code"
            rows={3}
            value={composer.rawText}
            oninput={(event: Event) => {
              composer.rawText = (
                event.currentTarget as HTMLTextAreaElement
              ).value;
            }}
            error={composer.rawError}
          />
          {#if composer.typed}
            <Text variant="caption">
              Sent as written, with encoding wire. The workflow may fail on it.
            </Text>
          {/if}
        {:else if kind === 'query'}
          <Text variant="caption">Takes no arguments.</Text>
        {/if}

        {#if kind === 'update'}
          <FormField
            id="update-id"
            label="Update ID"
            description="The host journals this ID with the exact run before sending, when it keeps receipts."
            error={composer.updateError}
          >
            <Input
              id="update-id"
              variant="code"
              value={composer.updateId}
              placeholder="amend-9"
              oninput={(event: Event) => {
                composer.updateId = (
                  event.currentTarget as HTMLInputElement
                ).value;
              }}
            />
          </FormField>
        {/if}

        {#if validation !== undefined}
          <div role="status" data-message-validation={validation.checked}>
            <Text variant="caption" as="p">
              {#if validation.checked === 'manifest'}
                The gateway checked this against the project manifest and sent
                nothing.
              {:else}
                Nothing was sent.
              {/if}
            </Text>
          </div>
        {/if}

        <div class="send">
          <Button
            type="submit"
            variant="primary"
            label={verb}
            disabled={!composer.canSend}
          />
          {#if kind === 'update'}
            <Button
              variant="ghost"
              label="Generate an ID"
              onclick={() => composer.generateUpdateId()}
            />
          {/if}
          {#if held?.reason === 'closed'}
            <Text variant="caption" as="span">
              The server refuses {kind === 'update' ? 'Updates' : 'Signals'} once
              a run is closed.
            </Text>
            <Button
              variant="secondary"
              label="Use a Query"
              onclick={() => composer.chooseKind('query')}
            />
          {:else if held?.reason === 'unconfirmed'}
            <Text variant="caption" as="span" data-held-unconfirmed>
              Held until the History shows whether the last Signal was recorded.
            </Text>
          {:else if held?.reason === 'no-worker'}
            <Text variant="caption" as="span">
              {kind === 'query'
                ? closed
                  ? 'A worker has to replay a closed run to answer a Query.'
                  : 'A worker has to run the workflow to answer a Query.'
                : 'A worker has to run the workflow to accept an Update.'}
            </Text>
          {:else if kind === 'query' && closed}
            <Text variant="caption" as="span">
              A closed run answers a Query by replaying its history on a worker.
            </Text>
          {/if}
        </div>
        {#if held?.reason === 'capability'}
          <CapabilityReason
            kind={held.kind}
            operation={kind === 'update'
              ? 'workflow.update'
              : 'workflow.signal'}
            consequence="Nothing is sent."
          />
        {/if}
      </form>
    {/if}

    {#if composer.result !== undefined}
      <Outcome
        result={composer.result}
        {execution}
        {workers}
        {journalHref}
        {historyHref}
      />
    {/if}
  </div>
</Section>

<style>
  .composer {
    display: grid;
    gap: var(--cinder-space-4);
    grid-template-columns: minmax(0, 1fr);
    max-inline-size: 36rem;
    justify-items: start;
  }
  .handlers,
  .args {
    display: grid;
    gap: var(--cinder-space-3);
    inline-size: 100%;
  }
  .handlers {
    gap: var(--cinder-space-1);
  }
  /* Where the row wraps, one control sits under another with a finger's room between them: the hit
     area of a button reaches past its face, and two that sit closer than that would overlap. */
  .send {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-4);
    align-items: center;
  }
  .signature {
    font-size: 0.9em;
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

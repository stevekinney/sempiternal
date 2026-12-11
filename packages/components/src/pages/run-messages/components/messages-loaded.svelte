<script lang="ts">
  // The loaded page: the composer is made here, once the reads have settled, so it starts from the
  // run as it is (a closed run opens on the one thing it answers, a Query) and from the source the
  // reads settled on.
  import { untrack } from 'svelte';
  import type { CapabilityKind } from '../../../lib/capability.js';
  import type { WorkerPresence, WorkflowExecution } from 'sempiternal-web';
  import { getTemporalUiHost } from '../../../host/context.js';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { getTemporalTransport } from 'temporal-svelte';
  import { createComposer } from '../composer.svelte.js';
  import type { MessageKind } from '../lib/handlers.js';
  import type { FormSource } from '../lib/source.js';
  import MessagesBody from './messages-body.svelte';

  let {
    execution,
    closed,
    workers,
    presence,
    source,
    queue,
    manifestFailure,
    domainViewHref,
    blocked,
    commands,
    journalHref,
    historyHref,
  }: {
    execution: WorkflowExecution;
    closed: boolean;
    workers: 'polling' | 'none' | 'unknown';
    presence: WorkerPresence | undefined;
    source: FormSource;
    queue: string | undefined;
    manifestFailure: { code: string; message: string } | undefined;
    domainViewHref: string | undefined;
    blocked: (
      kind: 'signal' | 'update',
      name: string,
    ) => CapabilityKind | undefined;
    commands: ReturnType<typeof createCommandOperation>;
    journalHref: string | undefined;
    historyHref: string | undefined;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const composer = createComposer({
    transport,
    execution: () => execution,
    source: () => source,
    closed: () => closed,
    workers: () => workers,
    commands: () => commands,
    initialKind: () => host().search.get('kind'),
    blocked: (kind, name) => blocked(kind, name),
    onkind: (kind: MessageKind) => host().setSearch({ kind }),
  });

  // A run that closes while the composer is open moves it to the one thing a closed run answers.
  let wasClosed = untrack(() => closed);
  $effect(() => {
    const now = closed;
    untrack(() => {
      if (now && !wasClosed) composer.chooseKind('query');
      wasClosed = now;
    });
  });
</script>

<MessagesBody
  {composer}
  {execution}
  {presence}
  {workers}
  {closed}
  {source}
  {queue}
  {manifestFailure}
  {domainViewHref}
  {journalHref}
  {historyHref}
/>

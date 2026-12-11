<script lang="ts">
  // The loading state of the Messages page: the body in the shape of what is coming. The frame
  // above it is real. The shape follows what the reads have answered so far (a closed run, a worker
  // that is or is not polling, the handlers a manifest declares), and until one has answered it
  // draws the commonest shape, so a page that was still reading never leaves a gap.
  import { VisuallyHidden } from '@lostgradient/cinder';
  import type { WorkerPresence, WorkflowExecution } from 'sempiternal-web';
  import type { createCommandOperation } from '../../../resources/command-operation.svelte.js';
  import { createComposer } from '../composer.svelte.js';
  import type { Handler } from '../lib/handlers.js';
  import type { FormSource } from '../lib/source.js';
  import MessagesBody from './messages-body.svelte';

  let {
    execution,
    closed,
    workers,
    presence,
    source,
    queue,
    commands,
  }: {
    execution: WorkflowExecution;
    closed: boolean;
    workers: 'polling' | 'none' | 'unknown';
    presence: WorkerPresence | undefined;
    /** The source the reads have settled on, or `undefined` while one is outstanding. */
    source: FormSource | undefined;
    queue: string | undefined;
    commands: ReturnType<typeof createCommandOperation>;
  } = $props();

  // What a worker's metadata usually lists: a query and a couple of signals, each described.
  const sample = (kind: Handler['kind'], name: string): Handler => ({
    kind,
    name,
    description: 'What this handler does',
    fields: undefined,
  });
  const shape = $derived<FormSource>(
    source ?? {
      kind: 'metadata',
      worker: 'answered',
      handlers: [
        sample('query', 'status'),
        sample('signal', 'approve'),
        sample('signal', 'reject'),
      ],
    },
  );
  const composer = createComposer({
    transport: () => {
      throw new Error('A placeholder sends nothing.');
    },
    execution: () => execution,
    source: () => shape,
    closed: () => closed,
    workers: () => workers,
    commands: () => commands,
    initialKind: () => undefined,
    blocked: () => undefined,
    inert: true,
  });
</script>

<div data-messages-loading aria-busy="true">
  <MessagesBody
    {composer}
    {execution}
    {presence}
    {workers}
    {closed}
    source={shape}
    {queue}
    manifestFailure={undefined}
    journalHref={undefined}
    historyHref={undefined}
    covered
  />
  <!-- Last, so it takes no part in the column's rhythm. -->
  <VisuallyHidden>Loading messages</VisuallyHidden>
</div>

<script lang="ts">
  // What sits above the composer: whether a worker polls the run's task queue, and where the forms
  // come from. Each is one statement, said once. The worker line is the shared `WorkerPresence`;
  // a closed run that has no worker is said here, because the shared notice talks of signals still
  // being recorded, which a closed run refuses.
  import { Badge, Callout, Link, Text } from '@lostgradient/cinder';
  import type { WorkerPresence as Presence } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import WorkerPresence from '../../../components/worker-presence.svelte';
  import { localTime } from '../../../lib/time.js';
  import type { FormSource } from '../lib/source.js';

  let {
    presence,
    closed,
    source,
    queue,
    manifestFailure,
    domainViewHref = undefined,
  }: {
    presence: Presence | undefined;
    closed: boolean;
    source: FormSource;
    /** The task queue the run is on, when the description says. */
    queue: string | undefined;
    /** Why the manifest could not be read, when it failed for a reason other than being absent. */
    manifestFailure: { code: string; message: string } | undefined;
    /** The domain view of this run's workflow type, when it registers a contract. */
    domainViewHref?: string | undefined;
  } = $props();
</script>

<div class="intro" data-shape-block="intro">
  {#if presence !== undefined}
    {#if closed && presence.recentPollers === 0}
      <div data-worker-presence="none">
        <Callout
          variant="warning"
          title={`No worker is polling the ${presence.taskQueue} task queue`}
        >
          A closed run answers a Query only by replaying its history on a
          worker, and with none polling the Query is held back. Temporal
          reported 0 recent pollers on <code>{presence.taskQueue}</code> at {localTime(
            presence.observedAt,
          )}. That is an observation, not a guarantee.
        </Callout>
      </div>
    {:else}
      <WorkerPresence {presence} />
    {/if}
  {/if}
  {#if manifestFailure !== undefined}
    <Callout variant="warning" title="The project manifest could not be read">
      <ErrorMessage
        message={manifestFailure.message}
        code={manifestFailure.code}
      >
        No arguments are checked against it.
      </ErrorMessage>
    </Callout>
  {/if}
  {#if source.kind === 'none' && source.failure !== undefined}
    <Callout variant="warning" title="The worker's handlers could not be read">
      <ErrorMessage message={source.failure.message} code={source.failure.code}>
        Type the handler's name below.
      </ErrorMessage>
    </Callout>
  {/if}
  <div class="source" data-form-source={source.kind}>
    {#if source.kind === 'manifest'}
      <Badge size="sm" variant="accent">Project manifest</Badge>
      <code>{source.source}</code>
      <Badge size="sm" monospace>{source.revision}</Badge>
      <Text variant="caption" as="span">
        Arguments are checked against it before anything is sent.
      </Text>
      {#if domainViewHref !== undefined}
        <Link variant="more" href={domainViewHref}>Domain view</Link>
      {/if}
    {:else if source.kind === 'metadata'}
      <Badge size="sm" variant="accent">Worker metadata</Badge>
      <Text variant="caption" as="span">
        {#if source.worker === 'answered'}
          Answered by a worker{#if queue !== undefined}{' '}on
            <code>{queue}</code>{/if}. It carries no argument schema, so nothing
          is checked before sending.
        {:else}
          Only a worker can answer the metadata Query, and none is polling. Type
          the handler's name; arguments are not checked.
        {/if}
      </Text>
    {:else if source.kind === 'rejected'}
      <Badge size="sm" variant="warning">Metadata rejected</Badge>
      <Text variant="caption" as="span">
        The worker rejected the metadata Query. Type the handler's name;
        arguments are not checked.
      </Text>
    {:else}
      <Badge size="sm">Nothing declared</Badge>
      <Text variant="caption" as="span">
        No manifest or contract names this workflow's handlers. Arguments are
        sent as raw JSON, unchecked.
      </Text>
    {/if}
  </div>
</div>

<style>
  .intro {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .source {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-3);
    align-items: center;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

<script lang="ts">
  // Which commands can do anything depends on whether a worker polls the run's task queue: the
  // server records and routes, but only a worker runs the workflow's code. The diagnosis is the
  // worker-presence shape an operation error carries: the queue, how many pollers Temporal
  // reported recently, and when. It is an observation, not a guarantee.
  import { Callout, Link, StatusDot, Text } from '@lostgradient/cinder';
  import type { WorkerPresence } from 'sempiternal-web';
  import { getTemporalUiHost } from '../host/context.js';
  import { resolveLink } from '../host/links.js';
  import { localTime } from '../lib/time.js';

  let {
    presence,
    operation = 'messages',
  }: {
    presence: WorkerPresence;
    operation?: 'messages' | 'stack-trace';
  } = $props();

  const host = getTemporalUiHost();
  const taskQueueHref = $derived.by(() => {
    const { connectionId, namespace } = host().scope;
    return namespace === undefined
      ? undefined
      : resolveLink(host().links, 'task-queue', {
          connectionId,
          namespace,
          taskQueue: presence.taskQueue,
          taskType: 'workflow',
        });
  });
</script>

<div
  class="presence"
  data-worker-presence={presence.recentPollers === 0 ? 'none' : 'polling'}
>
  {#if presence.recentPollers > 0}
    <div class="line">
      <StatusDot status="online" label="Workers polling" />
      <Text as="span">
        {presence.recentPollers}
        {presence.recentPollers === 1 ? 'worker polls' : 'workers poll'}
        {#if taskQueueHref}<Link href={taskQueueHref} underline="always">
            <code>{presence.taskQueue}</code>
          </Link>{:else}<code>{presence.taskQueue}</code>{/if}, reported {localTime(
          presence.observedAt,
        )}.
      </Text>
    </div>
  {:else}
    <Callout
      variant="warning"
      title={`No worker is polling the ${presence.taskQueue} task queue`}
    >
      {#if operation === 'stack-trace'}
        A stack trace is a Query, and only a worker can run it. With none
        polling, it would wait until its deadline and fail without an answer, so
        it is held back.
      {:else}
        Signals and cancellation are still recorded, but nothing reacts until a
        worker polls. Queries and updates need a worker to run the workflow's
        code, so they are held back.
      {/if}
      Temporal reported 0 recent pollers on <code>{presence.taskQueue}</code> at {localTime(
        presence.observedAt,
      )}. That is an observation, not a guarantee, and a run pinned to a build
      also needs a worker on that build.
      {#if taskQueueHref}<Link href={taskQueueHref} underline="always">
          See the task queue
        </Link>{/if}
    </Callout>
  {/if}
</div>

<style>
  .presence {
    display: grid;
    gap: var(--cinder-space-3);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
</style>

<script lang="ts">
  // Which commands can do anything depends on whether a worker polls the run's task queue: the
  // server records and routes, but only a worker runs the workflow's code. The diagnosis is the
  // worker-presence shape an operation error carries: the queue and how many pollers Temporal
  // reported recently. It is an observation, so the line says "reported" and nothing stronger.
  // Which scenario is shown is the prototype's choice (see the example controls), not this line's.
  import { Callout, Link, StatusDot, Text } from '@lostgradient/cinder';
  import { pollers } from '../sample';
  import { taskQueueHref, taskQueueOf } from '../links';
  import { prototype } from '../state.svelte';

  const queue = $derived(taskQueueOf(prototype.runId) ?? 'orders');
</script>

{#if prototype.scenario === 'open-polling'}
  <div class="line">
    <StatusDot status="online" label="Workers polling" />
    <Text as="span">{pollers.length} workers poll <Link href={taskQueueHref(queue)}><code>{queue}</code></Link>, last seen {pollers[0].lastAccess}, on builds <code>{pollers[0].build}</code> and <code>{pollers[1].build}</code></Text>
  </div>
{:else if prototype.scenario === 'open-no-worker'}
  <Callout variant="warning">
    No worker polls <code>{queue}</code>. Signals and cancellation are still recorded; queries and updates wait for one.
    <Link href={taskQueueHref(queue, { taskType: 'workflow', pollers: 'none' })}>Diagnose the queue</Link>
  </Callout>
{:else}
  <Text>This run is closed. A query still works, because a worker replays the history to answer it. Signals, updates and cancellation are refused by the server.</Text>
{/if}

<style>
  .line { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
</style>

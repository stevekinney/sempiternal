<script lang="ts">
  import { Badge, CodeBlock, Collapsible, Link, Section, Spotlight, Text, Timeline } from '@lostgradient/cinder';
  import RunFrame from '../components/run-frame.svelte';
  import { failureOf } from '../run-analysis';
  import { runs, type SampleRun } from '../sample';
  import { href, runHref } from '../links';
  import { prototype } from '../state.svelte';

  const sample = $derived(runs[prototype.runId]);
  const failure = $derived(failureOf(sample));
  // A run that is still open has not failed yet, whatever its recorded history later shows.
  const kindLabel: Record<string, string> = { application: 'Application error', activity: 'Activity failed', childWorkflowExecution: 'Child workflow failed', timeout: 'Timeout', canceled: 'Canceled', terminated: 'Terminated' };
  const biller = runs['cross-biller'];
  // Temporal's own wrapper messages say nothing the layer's kind does not, so they are not repeated.
  const generic = /^(Activity task failed|Child Workflow execution failed|Workflow execution failed)$/i;

  type Step = { id: string; cause: NonNullable<typeof failure>['chain'][number]; run: SampleRun; events: { id: number; type: string; note: string }[] };
  const eventsOf = (run: SampleRun, codes: number[], note: (code: number) => string) =>
    run.events.filter((event) => codes.includes(event.typeCode)).map((event) => ({ id: event.id, type: event.type, note: note(event.typeCode) }));

  /**
   * The chain from the root cause out to this run's failure. The root cause is the Spotlight; the
   * layers that wrap it follow, each with the events that record it, so the reader follows one path.
   */
  const steps = $derived.by((): Step[] => {
    if (!failure) return [];
    const chain = failure.chain;
    // When the failure came up through a child, the activity layers happened inside the child.
    const throughChild = chain.some((cause) => cause.kind === 'childWorkflowExecution');
    const inner = throughChild && prototype.runId === 'cross-coordinator' ? biller : sample;
    return [...chain].reverse().map((cause, index) => {
      if (cause.kind === 'childWorkflowExecution') return { id: `layer-${index}`, run: sample, cause, events: eventsOf(sample, [33, 3], (code) => (code === 33 ? 'The child failed' : 'This run failed')) };
      if (cause.kind === 'activity') return { id: `layer-${index}`, run: inner, cause, events: eventsOf(inner, [13, 3], (code) => (code === 13 ? 'The activity failed' : 'That workflow failed')) };
      return { id: `layer-${index}`, run: inner, cause, events: eventsOf(inner, [11], () => 'The attempt that raised it') };
    });
  });
  const root = $derived(steps[0]);
  const wrappers = $derived(steps.slice(1));
  const activityName = $derived(failure?.chain.find((cause) => cause.kind === 'activity')?.type ?? '');
  const eventLink = (step: Step, event: { id: number }) => href('run-history', { run: step.run.historyId, event: String(event.id), scenario: 'closed' });
</script>

<RunFrame tab="run-failure">
  <!-- The frame sends a run with no failure to its Now tab, so there is nothing to draw until it has one. -->
  {#if failure && root}
    <div class="focal">
      <Spotlight value={root.cause.message} status="danger" statusLabel="Root cause" />
      <div class="origin">
        <Text as="p">
          Raised inside {#if activityName}activity <code>{activityName}</code>{:else}the workflow code{/if}{#if root.run !== sample}, in <Link href={runHref(root.run, 'run-failure')}><code>{root.run.workflowId}</code></Link>{/if}.
          {#if root.cause.nonRetryable}<Badge size="sm" variant="warning">Non-retryable</Badge>{:else}Retryable, so it failed only after its retries ran out.{/if}
        </Text>
        <ul class="events">
          {#each root.events as event (event.id)}
            <li><Link href={eventLink(root, event)}><code>#{event.id}</code> {event.type}</Link><span class="note">{event.note}</span></li>
          {/each}
        </ul>
        {#if root.cause.stack}
          <Collapsible variant="disclosure" trigger={`Stack trace, ${root.cause.stack.split('\n').length} lines`}>
            <CodeBlock code={root.cause.stack} language="text" wrap />
          </Collapsible>
        {/if}
      </div>
    </div>

    {#if wrappers.length}
      <Section title="Then it wrapped" level={2}>
        <div class="chain"><Timeline label="Failure chain" variant="rail" entries={wrappers.map((step) => ({ id: step.id, datetime: '', timestamp: '', title: kindLabel[step.cause.kind] ?? step.cause.kind, tone: 'info' as const }))}>
          {#snippet children(entry)}
            {@const step = wrappers.find((item) => item.id === entry.id)}
            {#if step}
              <div class="layer">
                <div class="head">
                  {#if step.cause.type}<Badge size="sm" monospace>{step.cause.type}</Badge>{/if}
                  <Text variant="caption" as="span">Workflow {#if step.run !== sample}<Link href={runHref(step.run, 'run-failure')}><code>{step.run.workflowId}</code></Link>{:else}<code>{step.run.workflowId}</code>{/if}</Text>
                </div>
                {#if step.cause.message && !generic.test(step.cause.message)}<Text>{step.cause.message}</Text>{/if}
                <ul class="events">
                  {#each step.events as event (event.id)}
                    <li><Link href={eventLink(step, event)}><code>#{event.id}</code> {event.type}</Link><span class="note">{event.note}</span></li>
                  {/each}
                </ul>
              </div>
            {/if}
          {/snippet}
        </Timeline></div>
      </Section>
    {/if}
  {/if}
</RunFrame>

<style>
  .focal { display: grid; gap: var(--cinder-space-4); }
  .origin { display: grid; gap: var(--cinder-space-3); }
  .layer { display: grid; gap: var(--cinder-space-2); min-inline-size: 0; }
  .head { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-3); align-items: center; }
  .events { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--cinder-space-1); }
  /* An event is a link, then a gap, then what it says about the layer in quiet text. */
  .events li { display: flex; flex-wrap: wrap; gap: var(--cinder-space-1) var(--cinder-space-4); align-items: baseline; }
  /* On a touch screen every row is already 44px tall, so the rows touch and the 44px is the rhythm. */
  @media (pointer: coarse) { .events { gap: 0; } }
  /* The failure chain has no timestamps; Cinder still draws an empty time cell that pushes each title in from its body. */
  .chain :global(.cinder-timeline-item__time:empty) { display: none; }
  .note { color: var(--cinder-text-muted); font-size: 0.9em; }
</style>

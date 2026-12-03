<script lang="ts">
  // What `workflow.result` returned for a closed run: its outcome and what only the result knows. The
  // header and the Spotlight already say the status, and the rail the run, so the facts here are only
  // the closing event, the failure or result, the retry state, and the run it continued into. With
  // followRuns it keeps going through each successor run until one is not continued.
  import { Badge, Callout, Collapsible, DescriptionList, Link, Select, Spotlight, Text, Toggle } from '@lostgradient/cinder';
  import ExampleControls from './example-controls.svelte';
  import StatusBadge from './status-badge.svelte';
  import { href, runHref } from '../links';
  import { duration, runs, shortRun } from '../sample';
  import { followedRuns, resultOf, resultStatuses, retryStates, type ResultStatus } from '../sample-observations';
  import { deepLink } from '../state.svelte';

  let { runId }: { runId: string } = $props();
  const sample = $derived(runs[runId]);
  const linked = deepLink.parameters.result;
  let example = $state(linked && resultStatuses.some((item) => item.value === linked) ? linked : 'own');
  let follow = $state(false);
  const chosen = $derived(example === 'own' ? undefined : (example as ResultStatus));
  const result = $derived(resultOf(runId, chosen));
  const label = $derived(resultStatuses.find((item) => item.value === result.status)?.label ?? result.status);
  const retry = $derived(retryStates.find((item) => item.value === result.retryState));
  const successors = $derived(result.status === 'continued-as-new' && example === 'own' ? followedRuns(runId) : []);
  const last = $derived(successors[successors.length - 1]);
  const headline = $derived(`${label} after ${duration(sample.endMs)}`);
  const facts = $derived([
    { term: 'Closing event', definition: `Event ${result.eventId}`, href: href('run-history', { run: runId, event: String(result.eventId), scenario: 'closed' }) },
    ...(result.failure ? [{ term: 'Failure', definition: result.failure, href: href('run-failure', { run: runId, scenario: 'closed' }) }] : []),
    ...(result.reason ? [{ term: 'Reason given', definition: result.reason }] : []),
    ...(result.status === 'completed' ? [{ term: 'Result', definition: 'One encoded payload', href: href('run-payloads', { run: runId, scenario: 'closed' }) }] : []),
    ...(result.retryState ? [{ term: 'Retry state', definition: { type: 'code', value: result.retryState } }] : []),
    ...(result.next ? [{ term: 'Continued into', definition: { type: 'identifier', value: result.next.runId }, href: runHref({ workflowId: result.next.workflowId, runId: result.next.runId }) }] : []),
  ]);
</script>

<ExampleControls>
  <Select
    id="result-example"
    label="Show the result as"
    size="sm"
    bind:value={example}
    options={[{ value: 'own', label: `This run's own outcome, ${sample.status.toLowerCase()}` }, ...resultStatuses.map((item) => ({ value: item.value, label: `An example: ${item.label.toLowerCase()}` }))]}
  />
</ExampleControls>

<div class="result">
  <Spotlight value={headline} />

  <DescriptionList items={facts} />

  {#if result.status === 'continued-as-new'}
    <Toggle id="follow-runs" label="Follow successor runs" bind:checked={follow} />
    {#if follow}
      {#if successors.length}
        <Callout variant="neutral" title={`Followed ${successors.length} ${successors.length === 1 ? 'run' : 'runs'} to the end of the chain`}>
          It stopped at <Link href={runHref({ workflowId: last.workflowId, runId: last.runId })}>run <code>{shortRun(last.runId)}</code></Link>, which ended <StatusBadge word={last.status} />. That run's result is the answer the chain gave.
        </Callout>
      {:else}
        <Callout variant="neutral" title="The next run is not captured">Following would read the successor's close event, which this prototype has no record of.</Callout>
      {/if}
    {/if}
    {#if !follow}<Text variant="caption">Without following, the result is the run it continued into, and the wait ends there.</Text>{/if}
  {/if}

  <div class="reading">
    <Collapsible trigger="How to read this result">
      <div class="plain">
        <Text as="p">The result comes from the recorded close event. It says what closed the run, not why it happened.</Text>
        <ul>
          {#each resultStatuses as item (item.value)}
            <li><Badge size="sm" monospace>{item.value}</Badge> {item.carries}</li>
          {/each}
        </ul>
      </div>
    </Collapsible>
    {#if retry}
      <Collapsible trigger="What each retry state means">
        <ul class="plain">
          {#each retryStates as item (item.value)}
            <li><Badge size="sm" monospace variant={item.value === result.retryState ? 'accent' : 'neutral'}>{item.value}</Badge> {item.text}</li>
          {/each}
        </ul>
      </Collapsible>
    {/if}
  </div>
</div>

<style>
  .result { display: grid; gap: var(--cinder-space-5); }
  .reading { display: grid; gap: var(--cinder-space-2); }
  .plain { display: grid; gap: var(--cinder-space-3); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--cinder-space-2); }
</style>

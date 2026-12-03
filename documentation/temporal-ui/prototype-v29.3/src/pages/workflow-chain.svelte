<script lang="ts">
  import StatusBadge from '../components/status-badge.svelte';
  import StatusText from '../components/status-text.svelte';
  import { Badge, Callout, DescriptionList, PageHeader, Section, Select, Text, Timeline } from '@lostgradient/cinder';
  import FitTable from '../components/fit-table.svelte';
  import { executionsHref, href, runHref } from '../links';
  import { executions, shortRun } from '../sample';
  import { exampleChildEdge, traceChain, traceLimits, type TraceLimit } from '../sample-observations';

  const chain = executions.filter((item) => item.group === 'Entity chain');

  // The captured chain ran without worker versioning, so each run's build is an example. On a real
  // server it comes from the run's first workflow task completed event, and the reason it moved
  // comes from the previous run's continued-as-new event.
  const builds = ['2026.11.06', '2026.11.06', '2026.11.06', '2026.11.13', '2026.11.13', '2026.11.13', '2026.11.13', '2026.11.20', '2026.11.20'];
  // Why a run is on its build, where that is worth saying: a short badge to scan, a sentence to read.
  const reasons: Record<number, { badge: string; tone: 'info' | 'warning' | 'neutral'; text: string }> = {
    2: { badge: 'Kept its pin', tone: 'neutral', text: 'Stayed on 2026.11.06 although 2026.11.13 was already current: the previous run [[Continued as new]] without upgrading' },
    3: { badge: 'Upgraded', tone: 'info', text: 'The previous run [[Continued as new]] and upgraded as it did, so this run started on the current build' },
    7: { badge: 'Ramped', tone: 'warning', text: 'Started on the ramping build: the deployment sent 25% of new runs there' },
  };
  const runs = chain.map((item, index) => ({ ...item, build: builds[index] ?? builds[builds.length - 1], index }));
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });

  // Newest first. A separator sits between two runs wherever the build changed.
  const entries = $derived(
    [...runs].reverse().flatMap((item, position) => {
      const run = {
        id: item.runId,
        datetime: item.startedAt,
        timestamp: time(item.startedAt),
        title: `Run ${shortRun(item.runId)}`,
        href: runHref({ workflowId: item.workflowId, runId: item.runId }),
        tone: item.status === 'Completed' ? ('success' as const) : ('info' as const),
      };
      const previous = runs[item.index - 1];
      if (!previous || previous.build === item.build) return [run];
      return [
        run,
        { id: `move-${item.runId}`, kind: 'separator' as const, datetime: item.startedAt, timestamp: time(item.startedAt), title: `Build changed from ${previous.build} to ${item.build}` },
      ];
    }),
  );
  const changes = $derived(runs.filter((item, index) => index > 0 && runs[index - 1].build !== item.build).length);
  const spans = $derived(
    runs.reduce<{ build: string; count: number }[]>((list, item) => {
      const last = list[list.length - 1];
      if (last && last.build === item.build) last.count += 1;
      else list.push({ build: item.build, count: 1 });
      return list;
    }, []),
  );
  const byId = new Map(runs.map((item) => [item.runId, item]));

  // The chain as `workflow.trace` reads it, rooted at the newest run.
  let limit = $state<TraceLimit>('default');
  const trace = $derived(traceChain(limit));
  const nodeOf = $derived(new Map(trace.nodes.map((node) => [node.runId, node])));
  const partialNodes = $derived(trace.nodes.filter((node) => node.history !== 'complete').length);
  const edgeRows = $derived(
    [...trace.edges, exampleChildEdge].map((edge, index) => ({
      id: `${edge.relation}-${index}`,
      relation: edge.relation === 'successor' ? 'Successor' : 'Parent and child',
      from: shortRun(edge.fromRunId),
      fromHref: runHref({ workflowId: edge.fromWorkflowId, runId: edge.fromRunId }),
      to: shortRun(edge.toRunId),
      toHref: edge.example ? '' : runHref({ workflowId: edge.toWorkflowId, runId: edge.toRunId }),
      seen: `Event ${edge.eventId} in run ${shortRun(edge.observedIn)}`,
      seenHref: edge.example ? '' : runHref({ workflowId: edge.fromWorkflowId, runId: edge.observedIn }, 'run-history', { event: String(edge.eventId) }),
      example: edge.example === true,
    })),
  );
</script>

<PageHeader headingLevel={1} title={chain[0].workflowId} description="An account entity that continues as new after each batch of deposits" />

<div class="detail">
  <div class="content">
    <Section title="Runs, newest first" level={2} description="The only rule on this list marks where the chain moved to another worker build. Builds are an example: the captured chain ran without worker versioning.">
      <Timeline {entries} label="Runs in this chain" variant="rail">
        {#snippet children(entry)}
          {@const item = byId.get(entry.id)}
          {#if item}
            {@const reason = reasons[item.index]}
            {@const node = nodeOf.get(item.runId)}
            <div class="body">
              <div class="badges">
                <StatusBadge word={item.status} />
                {#if item.index === runs.length - 1}<Badge size="sm" variant="accent">Current run</Badge>{/if}
                <Badge size="sm" monospace>{item.build}</Badge>
                {#if reason}<Badge size="sm" variant={reason.tone}>{reason.badge}</Badge>{/if}
                <Text variant="caption" as="span">{item.events} events</Text>
              </div>
              <Text variant="caption" as="span">
                {#if !node}Not inspected: the trace stopped before this run
                {:else if node.history === 'partial'}History partial: {node.inspectedEvents} of {item.events} events inspected
                {:else}Closed by Event {item.events}{item.index < runs.length - 1 ? ', which named the next run' : ''}{/if}
              </Text>
              {#if reason}<Text variant="caption" as="span"><StatusText text={reason.text} /></Text>{/if}
            </div>
          {/if}
        {/snippet}
      </Timeline>
    </Section>

    <Section title="How the trace reads this chain" level={2} description="Each edge is a relation read from History, with the run and Event that established it.">
      <div class="trace">
        <Select
          id="trace-limit"
          label="Trace limits"
          size="sm"
          bind:value={limit}
          options={(Object.keys(traceLimits) as TraceLimit[]).map((key) => ({ value: key, label: traceLimits[key].label }))}
        />
        {#if trace.partial}
          <Callout variant="warning" title="The trace stopped early">
            It inspected {trace.nodes.length} of {runs.length} runs{trace.notReached ? `, because maxRuns is ${trace.limits.maxRuns}. ${trace.notReached === 1 ? 'The oldest run is' : `${trace.notReached} older runs are`} not inspected` : ''}{partialNodes ? `${trace.notReached ? '. ' : ''}${partialNodes} ${partialNodes === 1 ? 'run was' : 'runs were'} cut off at ${trace.limits.maxEventsPerRun} events` : ''}. A partial trace shows the relations it found; it does not say there are no others. Raise <code>maxRuns</code> up to 32, or <code>maxEventsPerRun</code> up to 2000, to read further.
          </Callout>
        {:else}
          <Callout variant="neutral" title="The trace is complete">Every run was read to its end, within maxRuns {trace.limits.maxRuns} and maxEventsPerRun {trace.limits.maxEventsPerRun}.</Callout>
        {/if}
        <FitTable
          caption="Relations between runs"
          columns={[
            { key: 'relation', label: 'Relation', custom: true },
            { key: 'from', label: 'From run', monospace: true },
            { key: 'to', label: 'To run', monospace: true },
            { key: 'seen', label: 'Established by' },
          ]}
          rows={edgeRows}
        >
          {#snippet cell({ row, value })}
            <span class="relation">{String(value)}{#if row.example}<Badge size="sm">Example</Badge>{/if}</span>
          {/snippet}
        </FitTable>
        <Text variant="caption">The last edge is an example: the captured chain started no child. A parent and child edge reads the same way, from the parent's start-child event.</Text>
      </div>
    </Section>
  </div>
  <aside class="rail" aria-label="Chain details">
    <DescriptionList
      stack
      items={[
        { term: 'Workflow type', definition: { type: 'code', value: chain[0].workflowType }, href: executionsHref(`WorkflowType = '${chain[0].workflowType}'`) },
        { term: 'Runs', definition: runsLinked, href: executionsHref(`WorkflowId = '${chain[0].workflowId}'`) },
        { term: 'Current run', definition: { type: 'identifier', value: chain[chain.length - 1].runId }, href: runHref({ workflowId: chain[0].workflowId, runId: chain[chain.length - 1].runId }) },
        { term: 'Events across all runs', definition: String(chain.reduce((sum, item) => sum + item.events, 0)) },
        { term: 'Build changes', definition: buildChanges },
        { term: 'Builds, oldest first', definition: spans.map((span) => `${span.build} for ${span.count} ${span.count === 1 ? 'run' : 'runs'}`).join(', then '), href: href('deployments') },
      ]}
    />
  </aside>
</div>

{#snippet runsLinked()}{chain.length}, each one but the last <StatusBadge word="Continued as new" />{/snippet}
{#snippet buildChanges()}{changes}, each where a run <StatusBadge word="Continued as new" />{/snippet}

<style>
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .body { display: grid; gap: var(--cinder-space-2); }
  .trace { display: grid; gap: var(--cinder-space-4); }
  .relation { display: inline-flex; gap: var(--cinder-space-2); align-items: center; }
  code { font-family: var(--cinder-font-mono); }
  .badges { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
</style>

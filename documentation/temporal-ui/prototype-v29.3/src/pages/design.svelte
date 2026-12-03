<script lang="ts">
  import FitTable from '../components/fit-table.svelte';
  import { DescriptionList, Link, PageHeader, Section, Text, Tree } from '@lostgradient/cinder';
  import { capturedAt, sdkVersion, serverVersion } from '../sample';

  const decisions = [
    { term: 'Product shape', definition: 'Both: a standalone app, ready to run for local development, assembled from a kit whose pieces can also build a hosted, multi-tenant version' },
    { term: 'Component system', definition: 'Cinder. Temporal-specific pieces, such as timelines and the command pipeline, are composed from Cinder parts; anything missing goes upstream' },
    { term: 'What / does', definition: 'Redirects on the server to the most specific place it can be sure of, and shows the connection chooser only when it cannot' },
    { term: 'Addresses', definition: 'Full words, built from the gateway\'s 17 resource reference kinds' },
  ];

  const principles = [
    { title: 'Every fact has a source and an age', body: 'Visibility is indexed and lags. Describe is current but momentary. History is permanent but late: an activity\'s start is written only when the attempt ends. Every value says which source it came from and when.' },
    { title: 'A command is a claim until its effect is seen', body: 'Dispatch ends in one of five outcomes, with guidance on whether a retry is safe. Every action ends by watching the resources it changes, not at "Sent".' },
    { title: 'Destructive and bulk actions are reviewed first', body: 'Terminate, delete, reset, batch, and removals start as a plan: the exact target, the evidence it was based on, a digest, and five minutes to apply it. Apply rechecks that evidence, but only a Nexus endpoint deletion sends the reviewed version to Temporal, so the page never promises nothing changed in between. A host can require the plan.' },
    { title: 'An observation is not proof of cause', body: 'A receipt records that a start was accepted locally; reading the run afterwards shows its state, not that your request produced it. Pages say what Temporal shows, not that it worked.' },
    { title: 'Identity is exact', body: 'A workflow ID names a chain of runs; a run ID names one run. Commands target exact runs, and a reset sends you to the run it created.' },
    { title: 'Every feature stays visible, with its reason', body: 'A capability is supported (stable or preview), or unknown, disabled, unsupported, or forbidden, with a reason. "Your server cannot" and "you may not" are different messages.' },
    { title: 'Payloads stay encoded until someone decodes them on purpose', body: 'The default shows what the server stores: encoding, key, and size. Decoding is a separately authorized step through the codec.' },
  ];

  const people = [
    { id: 'responder', person: 'On-call responder', question: 'What is broken, how widely, why, and did my fix work?', pages: 'Attention, Executions, Run, Command journal' },
    { id: 'developer', person: 'Developer', question: 'What did my workflow do, and what is it waiting on?', pages: 'Run, Workflow chain, Messages, export for replay' },
    { id: 'operator', person: 'Platform operator', question: 'Are workers keeping up, and is this rollout safe?', pages: 'Task queue, Workers, Deployments, Schedules, Batches' },
    { id: 'domain', person: 'Domain user', question: 'Where is order 123, and can I approve it?', pages: 'Domain view' },
    { id: 'administrator', person: 'Administrator', question: 'Who changed what, and how is the server configured?', pages: 'Namespace settings, Clusters, Nexus endpoints, Command journal' },
  ];

  const layers = [
    { term: 'Routes', definition: 'The standalone app or a hosted app. The URL holds all view state; the host owns sign-in' },
    { term: 'Temporal kit', definition: 'Run panel, lenses, evidence badge, command pipeline, journal: Temporal-specific components composed from Cinder' },
    { term: 'Cinder', definition: 'Controls, lists, tables, layout, and both themes' },
    { term: 'temporal-svelte', definition: 'Read, loader, live, history, payload, and command resources, keyed by resource reference' },
    { term: 'temporal-gateway', definition: '111 typed operations over HTTP: 44 reads, 62 commands, 5 live observations, across 18 families' },
    { term: 'Gateway server', definition: 'Installs the chosen operations, authorizes each one against its target, runs the codec, and calls Temporal with the official SDK client' },
  ];

  const pipeline = [
    { id: 'preflight', label: 'Preflight', description: 'Capability, authorization, conflict tokens' },
    { id: 'review', label: 'Review', description: 'Exact target, the evidence, and a digest; required for destructive and bulk actions' },
    { id: 'dispatch', label: 'Dispatch', description: 'With an idempotency key' },
    { id: 'outcome', label: 'Outcome', description: 'Rejected, accepted, completed, or unknown' },
    { id: 'observe', label: 'Observe', description: 'Watch what Temporal shows, without claiming the request caused it' },
    { id: 'journal', label: 'Journal', description: 'Recorded with its result' },
  ];

  const gaps = [
    'Task queues cannot be listed. They are discovered through workers, deployments, and the runs that use them.',
    'Earlier activity attempts leave no history. Only the last attempt is recorded; the current one comes from Describe.',
    'There is no catalog of workflow types. Visibility counts grouped by type stand in for one.',
    'Open-source Temporal records no reliable caller identity. Every name in a history is self-reported.',
    'There are no metrics beyond per-queue statistics.',
    'The server never sees source code, so code-aware lenses need workflow bundles the host registers. Two planned ones: whether a patch is safe to remove because no open run still takes its old branch, and whether a run will replay on the build you want to move it to.',
    'A workflow chain can change builds at each continue-as-new. The server keeps no list of those changes; the chain page rebuilds it from each run\'s first workflow task and the continued-as-new event before it.',
    'Rejected updates and queries leave no event. The command journal is their only record.',
  ];

  const exists = [
    'Every operation schema, with its behavior, capability, idempotency, and invalidations',
    'Inspectors for failures, links, callbacks, pending work, and task issues',
    'Diagnostic evidence, read suggestions, and replay or diagnostic export',
    'Svelte resources: read, loader, live query, history, payload, domain, and search with URL state',
  ];
  const build = [
    'The app shell, page set, and command palette',
    'The evidence badge that shows each value\'s source and age',
    'The lens library, tested against captured histories',
    'The command journal, and a command tracker that knows all five dispatch outcomes and an observing state',
    'The rollout and reset flows',
  ];

  let expandedIds = $state(['connection', 'namespace', 'executions', 'run', 'platform', 'administration']);
</script>

<PageHeader headingLevel={1} title="A Temporal UI from first principles" description="Pages and architecture derived from the questions people bring to a Temporal server, built on temporal-gateway and temporal-svelte, and composed with Cinder." />

<Section title="Decisions so far" level={2}>
  <DescriptionList items={decisions} variant="two-column" />
</Section>

<Section title="The mental model" level={2}>
  <div class="principles">
    {#each principles as principle (principle.title)}
      <div class="principle">
        <Text variant="h4" as="h3">{principle.title}</Text>
        <Text>{principle.body}</Text>
      </div>
    {/each}
  </div>
</Section>

<Section title="Who arrives with what question" level={2}>
  <FitTable
    caption="People and their questions"
    columns={[
      { key: 'person', label: 'Person', rowHeader: true },
      { key: 'question', label: 'Their question' },
      { key: 'pages', label: 'Where they go' },
    ]}
    rows={people}
  />
</Section>

<Section title="Route map" level={2}>
  <Tree aria-label="Routes" bind:expandedIds>
    <Tree.Item id="connections" label="/connections: choose a server" />
    <Tree.Item id="connection" label="/connections/:connectionId" branch>
      <Tree.Item id="namespaces" label="namespaces: list and register" />
      <Tree.Item id="nexus" label="nexus-endpoints/:endpointId" />
      <Tree.Item id="clusters" label="clusters" />
      <Tree.Item id="journal" label="command-journal" />
      <Tree.Item id="namespace" label="namespaces/:namespace: attention" branch>
        <Tree.Item id="executions" label="executions" branch>
          <Tree.Item id="chain" label="workflows/:workflowId: the chain of runs" />
          <Tree.Item id="run" label="workflows/:workflowId/runs/:runId" branch>
            <Tree.Item id="run-tabs" label="history, failure, messages, payloads, actions" />
          </Tree.Item>
          <Tree.Item id="activity" label="activities/:activityId/runs/:runId" />
          <Tree.Item id="nexus-operation" label="nexus-operations/:operationId/runs/:runId" />
        </Tree.Item>
        <Tree.Item id="platform" label="Platform" branch>
          <Tree.Item id="schedules" label="schedules/:scheduleId" />
          <Tree.Item id="task-queues" label="task-queues, then task-queues/:taskQueue/:taskType" />
          <Tree.Item id="workers" label="workers/:workerInstanceKey" />
          <Tree.Item id="deployments" label="deployments, then deployments/:deploymentName/versions/:buildId" />
          <Tree.Item id="batches" label="batches/:jobId" />
        </Tree.Item>
        <Tree.Item id="administration" label="Administration" branch>
          <Tree.Item id="settings" label="settings" />
          <Tree.Item id="types" label="workflow-types/:workflowType: domain views" />
        </Tree.Item>
      </Tree.Item>
    </Tree.Item>
  </Tree>
</Section>

<Section title="Navigation shows one level" level={2} description="The menu lists only the pages that apply where you are, and never a row you cannot open.">
  <DescriptionList
    variant="two-column"
    items={[
      { term: 'Connections', definition: 'Shows the connection pages for the remembered connection, or the first profile at first. A menu of only Connections would be one row, and these rows all work.' },
      { term: 'In a connection', definition: 'Connections, Namespaces, Nexus endpoints, Clusters and Command journal.' },
      { term: 'In a namespace', definition: 'Attention, Project status, Executions, Schedules, Task queues, Workers, Deployments, Batches and Namespace settings, with a way back up to the connection.' },
      { term: 'A run', definition: 'Its six views are tabs on the run page, not menu rows. The menu stays on the namespace pages, with Executions marked as its parent.' },
      { term: 'A detail page', definition: 'A workflow chain, a task queue, a deployment and the rest are reached from their list or a link. Each design note says what reaches it.' },
    ]}
  />
</Section>

<Section title="Architecture" level={2}>
  <DescriptionList items={layers} variant="two-column" />
</Section>

<Section title="Every command goes through one pipeline" level={2}>
  <ol class="list">{#each pipeline as step (step.id)}<li><strong>{step.label}</strong>: {step.description}</li>{/each}</ol>
</Section>

<Section title="What the API cannot answer" level={2}>
  <ul class="list">
    {#each gaps as gap (gap)}<li>{gap}</li>{/each}
  </ul>
</Section>

<Section title="What exists, and what has to be built" level={2}>
  <div class="columns">
    <div>
      <Text variant="h4" as="h3">Already in the packages</Text>
      <ul class="list">{#each exists as item (item)}<li>{item}</li>{/each}</ul>
    </div>
    <div>
      <Text variant="h4" as="h3">To build</Text>
      <ul class="list">{#each build as item (item)}<li>{item}</li>{/each}</ul>
    </div>
  </div>
</Section>

<Section title="About this prototype" level={2}>
  <Text>
    Executions and runs are 132 real histories captured on {capturedAt} from Temporal {serverVersion} with TypeScript SDK {sdkVersion}. Schedules, workers, deployments, batches, and the journal are examples. Every page has its design notes underneath; turn them off with the toggle at the top. Start with <Link href="#attention" underline="always">the attention page</Link>.
  </Text>
</Section>

<style>
  .principles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: var(--cinder-space-5) var(--cinder-space-6);
  }
  .principle {
    display: grid;
    gap: var(--cinder-space-2);
    align-content: start;
  }
  .columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: var(--cinder-space-6);
  }
  .columns > div {
    display: grid;
    gap: var(--cinder-space-2);
    align-content: start;
  }
  .list {
    margin: 0;
    padding-inline-start: 1.2em;
    display: grid;
    gap: var(--cinder-space-2);
  }
</style>

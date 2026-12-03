// Every route in the design: its real path, the Cinder archetype it follows, and its design notes.
// The prototype navigates by hash, `#name` or `#name~parameter_value`, because an artifact carries
// only the fragment of its link. The parameters name the run, event, query, or row a page shows;
// links.ts explains the format.

/**
 * Where a page sits in the hierarchy, which decides the navigation it shows. The navigation lists
 * only the current level: the pages of one connection, or the pages of one namespace. A page that
 * is a detail of a list is reached from that list or from a link, never from the menu.
 */
export type RouteLevel = 'design' | 'connection' | 'namespace';

export type RouteNotes = {
  /** The question a person brings to this page. */
  question: string;
  /** Who comes here first. */
  audience: string;
  /** The Cinder page archetype the page follows, and its focal element. */
  archetype: string;
  focal: string;
  /** Gateway operations, by behavior. */
  reads: string[];
  live: string[];
  commands: string[];
  /** States the page has to design for, beyond the happy path. */
  states: string[];
  /** Where the page links to. */
  leadsTo: string;
};

export type RouteDefinition = {
  id: string;
  level: RouteLevel;
  /** True when the page is a row in the navigation of its level. */
  menu?: boolean;
  /** For a page outside the menu: the menu page it belongs under, which the navigation marks as current. */
  parent?: string;
  /** What reaches a page that is not in the menu. */
  reachedFrom?: string;
  /** What the page looks like while it loads and when it has nothing to show. */
  shape?: 'collection' | 'detail';
  label: string;
  /** The route pattern, in full words. */
  pattern: string;
  /** The same route with this prototype's sample identifiers filled in. */
  example: string;
  notes?: RouteNotes;
};

const connection = '/connections/:connectionId';
const namespace = `${connection}/namespaces/:namespace`;
const run = `${namespace}/workflows/:workflowId/runs/:runId`;
const sampleNamespace = '/connections/local/namespaces/default';

const runStates = [
  'The run is still open, so History is incomplete and the page follows it live',
  'History has a gap because a page failed to load, so the gap is shown rather than hidden',
  'The run was reset, so the page names the new run and links to it',
  'You cannot read payloads or send commands, so those controls say why',
];

export const routes: RouteDefinition[] = [
  { id: 'design', level: 'design', label: 'The design', pattern: '', example: '' },
  {
    id: 'root',
    level: 'design',
    label: 'What / does',
    pattern: '/',
    example: '/',
    notes: {
      question: 'Where should I start?',
      audience: 'Everyone, on every visit',
      archetype: 'None: a server-side redirect',
      focal: 'The page it sends you to',
      reads: ['server.health', 'namespace.list', 'namespace.describe'],
      live: [],
      commands: [],
      states: ['Signed out (hosted only)', 'One connection and one namespace', 'A remembered namespace that still exists and still allows you in', 'One connection with several namespaces, which shows its namespaces', 'Anything else, which shows the connection chooser'],
      leadsTo: 'A namespace, a connection’s namespaces, or the connection chooser',
    },
  },
  {
    id: 'connections',
    level: 'connection', menu: true, shape: 'collection',
    label: 'Connections',
    pattern: '/connections',
    example: '/connections',
    notes: {
      question: 'Which Temporal server do I want, and is it up?',
      audience: 'Everyone, when there is more than one choice',
      archetype: 'Browse',
      focal: 'The list of connections, most recently used first',
      reads: ['connection.doctor', 'server.health', 'server.system-info', 'server.cluster-info', 'namespace.list', 'connection.capabilities'],
      live: [],
      commands: [],
      states: ['A doctor check that fails, such as TLS or authentication, named rather than reported as unreachable', 'A skipped check, such as a profile with no codec', 'A connection you can reach but cannot list namespaces on', 'A server that supports a feature only in preview', 'A result per proposed call, up to 20'],
      leadsTo: 'A namespace',
    },
  },
  {
    id: 'namespaces',
    level: 'connection', menu: true, shape: 'collection',
    label: 'Namespaces',
    pattern: `${connection}/namespaces`,
    example: '/connections/local/namespaces',
    notes: {
      question: 'Which namespaces exist here, and how are they configured?',
      audience: 'Administrator',
      archetype: 'Collection',
      focal: 'The namespace list, with one labelled "Register namespace" action',
      reads: ['namespace.list', 'namespace.describe'],
      live: [],
      commands: ['namespace.register', 'namespace.delete', 'plan.prepare', 'plan.show', 'plan.apply'],
      states: ['Listing needs a connection-level grant you do not have', 'A namespace being deleted', 'A deletion plan that expired, or whose namespace changed, before apply', 'An action held back by a capability result', 'A paused run, whose Pause row is Resume'],
      leadsTo: 'A namespace',
    },
  },
  {
    id: 'nexus-endpoints',
    level: 'connection', menu: true, shape: 'collection',
    label: 'Nexus endpoints',
    pattern: `${connection}/nexus-endpoints/:endpointId`,
    example: '/connections/local/nexus-endpoints/payments',
    notes: {
      question: 'Where does a Nexus call to this endpoint go?',
      audience: 'Platform operator',
      archetype: 'Collection, with a detail page per endpoint',
      focal: 'The endpoint list',
      reads: ['nexus-endpoint.list', 'nexus-endpoint.describe'],
      live: [],
      commands: ['nexus-endpoint.create', 'nexus-endpoint.update', 'nexus-endpoint.delete', 'plan.prepare', 'plan.show', 'plan.apply'],
      states: ['An update rejected because the endpoint version changed underneath you'],
      leadsTo: 'The target namespace and task queue',
    },
  },
  {
    id: 'clusters',
    level: 'connection', menu: true, shape: 'collection',
    label: 'Clusters',
    pattern: `${connection}/clusters`,
    example: '/connections/local/clusters',
    notes: {
      question: 'Which clusters replicate with this one?',
      audience: 'Administrator',
      archetype: 'Collection',
      focal: 'The cluster list',
      reads: ['cluster.list'],
      live: [],
      commands: ['cluster.connect', 'cluster.remove', 'plan.prepare', 'plan.show', 'plan.apply'],
      states: ['A peer that is connected but not replicating', 'A server whose cluster cursor repeats, which the gateway reports as an invalid response'],
      leadsTo: 'Nothing: clusters are a leaf',
    },
  },
  {
    id: 'command-journal',
    level: 'connection', menu: true, shape: 'collection',
    label: 'Command journal',
    pattern: `${connection}/command-journal`,
    example: '/connections/local/command-journal',
    notes: {
      question: 'Did the things I asked for actually happen?',
      audience: 'Responder, auditor',
      archetype: 'Detail, as a Timeline of commands',
      focal: 'The most recent command whose effect Temporal does not show yet',
      reads: ['receipt.list', 'receipt.get', 'receipt.reconcile', '(the app-kept journal for everything that is not a workflow start)', 'receipt.inspect-write'],
      live: ['(each command not yet observed watches the resources it invalidates)'],
      commands: [],
      states: ['A workflow start whose receipt is unconfirmed, because the run that accepted it was never recorded', 'An unknown outcome that must be reconciled before a retry', 'A rejected update, which leaves no event anywhere else', 'An observation that matches the request without proving the request caused it', 'A host with no receipt directory, so starts are journaled like every other command', 'Workflow Updates and batch starts and stops have receipts too, with local preparation or acceptance evidence'],
      leadsTo: 'The target of each command',
    },
  },
  {
    id: 'attention',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Attention',
    pattern: namespace,
    example: sampleNamespace,
    notes: {
      question: 'What needs a person right now?',
      audience: 'On-call responder',
      archetype: 'Focus list',
      focal: 'The Spotlight count, then the first row',
      reads: ['workflow.count', 'view.run', 'task-queue.section', 'deployment.list', 'schedule.list', 'batch.list', 'worker.list', 'view.export', 'view.import', 'view.run with enrichment'],
      live: [],
      commands: [],
      states: ['Nothing needs you, which says so plainly', 'A count is stale because Visibility lags, which shows a quiet age'],
      leadsTo: 'Executions with the query behind each row, a task queue, a deployment, a schedule, a batch',
    },
  },
  {
    id: 'project-status',
    level: 'namespace', menu: true, shape: 'detail',
    label: 'Project status',
    pattern: `${namespace}/status`,
    example: `${sampleNamespace}/status`,
    notes: {
      question: 'Is the connection, are the queues I care about, and are my runs answering right now?',
      audience: 'On-call responder, developer',
      archetype: 'Focus list',
      focal: 'The Spotlight count of reads that answered, then the per-child tables',
      reads: ['connection.status', 'connection.doctor', 'task-queue.diagnose', 'workflow.describe'],
      live: [],
      commands: [],
      states: ['One child fails and the rest still show, each with its own time or error', 'The host has no doctor handler, so connection diagnostics need host configuration', 'Doctor answers and a check fails, which is observed, not unavailable', 'An empty selection is valid', 'Four queues and eight runs is the limit', 'The browser repeats snapshots; the NDJSON watch stream is the CLI\u2019s'],
      leadsTo: 'A Task Queue, an exact Run',
    },
  },
  {
    id: 'executions',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Executions',
    pattern: `${namespace}/executions`,
    example: `${sampleNamespace}/executions`,
    notes: {
      question: 'Which runs match this, and how many?',
      audience: 'Responder, developer',
      archetype: 'Collection',
      focal: 'The result list, with "Start workflow" as the one primary action',
      reads: ['workflow.search', 'workflow.count', 'view.list', 'view.get', 'view.run', 'namespace.search-attributes', 'application.describe', 'standalone-activity.list', 'standalone-activity.count', 'standalone-nexus.list', 'standalone-nexus.count', 'archival.workflow-search', 'view.export', 'view.import', 'view.run with enrichment'],
      live: [],
      commands: ['workflow.start', 'workflow.signal-with-start', 'view.save', 'view.delete', 'batch.start', 'plan.prepare', 'plan.show', 'plan.apply'],
      states: ['A query the server rejects, with its message', 'No results for a filter', 'A built-in view, which cannot be changed or deleted', 'A host with no views directory, so views cannot be saved', 'Start arguments the manifest rejects before anything is sent', 'The runs still pinned to a deployment version, reached from that version', 'Results from the archive instead of Visibility', 'Rows selected for a batch'],
      leadsTo: 'A workflow chain, a run, every run of a workflow type, a batch',
    },
  },
  {
    id: 'workflow-chain',
    level: 'namespace', parent: 'executions', reachedFrom: 'Executions, or a link from a run', shape: 'detail',
    label: 'Workflow chain',
    pattern: `${namespace}/workflows/:workflowId`,
    example: `${sampleNamespace}/workflows/account-mwocumce`,
    notes: {
      question: 'How did this workflow get here, run by run?',
      audience: 'Developer',
      archetype: 'Detail with inspector',
      focal: 'The Timeline of runs, newest first, with the current run marked and each build change ruled off',
      reads: ['workflow.trace', 'workflow.result', 'workflow.describe', 'workflow.search'],
      live: [],
      commands: [],
      states: ['A trace that stopped at its run limit, so earlier runs are not shown', 'A chain that is still running', 'A chain whose earlier runs aged out of retention, so where its build changed is unknown', 'A run that has not completed a workflow task yet, so its build is not known', 'A chain that never used worker versioning, which shows no builds at all'],
      leadsTo: 'Each run, and the deployment version each run ran on',
    },
  },
  {
    id: 'run-now',
    level: 'namespace', parent: 'executions', reachedFrom: 'Executions, a link from a workflow, or the command journal', shape: 'detail',
    label: 'Run: what is open now',
    pattern: run,
    example: `${sampleNamespace}/workflows/activityShapes/runs/:runId`,
    notes: {
      question: 'What is this run doing, or waiting for, right now?',
      audience: 'On-call responder',
      archetype: 'Detail with inspector',
      focal: 'The Spotlight sentence, then the list of what is open',
      reads: ['workflow.explain', 'workflow.result', 'workflow.stack-trace', 'workflow.describe', 'attached-nexus.describe'],
      live: ['history.follow'],
      commands: ['attached-activity.pause', 'attached-activity.resume', 'attached-activity.reset', 'attached-activity.update-options'],
      states: [...runStates, 'There is no empty state: a run always has its Started event, so something is always open or recorded'],
      leadsTo: 'Child runs, the event behind each open item, the task queue, and the deployment version',
    },
  },
  {
    id: 'run-history',
    level: 'namespace', parent: 'executions', reachedFrom: 'The other tabs of the same run', shape: 'detail',
    label: 'Run: history',
    pattern: `${run}/history`,
    example: `${sampleNamespace}/workflows/activityShapes/runs/:runId/history`,
    notes: {
      question: 'What did this run do, in order, and what does the record leave out?',
      audience: 'Developer',
      archetype: 'Detail, with a lens switch',
      focal: 'The event log, or the timeline lens',
      reads: ['history.page', 'history.reverse-page'],
      live: ['history.follow'],
      commands: [],
      states: [...runStates, 'There is no empty state: History always holds at least the Started event'],
      leadsTo: 'Any event, and the runs it links to',
    },
  },
  {
    id: 'run-failure',
    level: 'namespace', parent: 'executions', reachedFrom: 'The other tabs of the same run', shape: 'detail',
    label: 'Run: failure',
    pattern: `${run}/failure`,
    example: `${sampleNamespace}/workflows/coordinator/runs/:runId/failure`,
    notes: {
      question: 'Why did this fail, and where did it start?',
      audience: 'On-call responder',
      archetype: 'Detail',
      focal: 'The one-line headline: what failed, caused by what',
      reads: ['workflow.result', 'history.page', 'workflow.describe'],
      live: [],
      commands: [],
      states: ['A failure body the server does not record, built from the event type', 'A child history you are not allowed to read', 'A run that has not closed with a failure: the tab is not offered, and its address opens Now'],
      leadsTo: 'The parent, the child, or the earlier run the failure came from',
    },
  },
  {
    id: 'run-messages',
    level: 'namespace', parent: 'executions', reachedFrom: 'The other tabs of the same run', shape: 'detail',
    label: 'Run: messages',
    pattern: `${run}/messages`,
    example: `${sampleNamespace}/workflows/order-ord-003/runs/:runId/messages`,
    notes: {
      question: 'What can I ask this run, and what can I tell it?',
      audience: 'Developer, domain user',
      archetype: 'Flow, one form per message',
      focal: 'The message you are composing',
      reads: ['application.describe', 'workflow.metadata', 'workflow.query', 'task-queue.section', 'receipt.inspect-write', 'receipt.reconcile'],
      live: ['workflow.poll-update', 'workflow-stream.poll'],
      commands: ['workflow.signal', 'workflow.update', 'workflow.update-with-start'],
      states: ['Typed forms from the project manifest, a registered contract, or only the handler names Worker metadata reports', 'Arguments the manifest rejects before anything is sent', 'Metadata the Worker rejects', 'No registered contract, so forms take raw JSON', 'A rejected update, which only the command journal records', 'A query against a closed run, which still needs a worker to replay it', 'No worker polling the task queue: queries and updates held back, signals recorded but not yet handled', 'A closed run, which refuses signals and updates', 'A repeated write is refused until it is reconciled', 'No receipt store'],
      leadsTo: 'The command journal, and the worker that answered a query',
    },
  },
  {
    id: 'run-payloads',
    level: 'namespace', parent: 'executions', reachedFrom: 'The other tabs of the same run', shape: 'collection',
    label: 'Run: payloads',
    pattern: `${run}/payloads`,
    example: `${sampleNamespace}/workflows/etl/runs/:runId/payloads`,
    notes: {
      question: 'What went in and came out, and what does it say?',
      audience: 'Developer',
      archetype: 'Detail',
      focal: 'The payload you selected',
      reads: ['workflow.describe', 'payload.decode', 'payload.download'],
      live: [],
      commands: [],
      states: ['Encrypted until you decode it', 'Decoding refused by the codec or by authorization', 'A payload too large to show inline'],
      leadsTo: 'The event that recorded each payload',
    },
  },
  {
    id: 'run-actions',
    level: 'namespace', parent: 'executions', reachedFrom: 'The other tabs of the same run', shape: 'detail',
    label: 'Run: actions',
    pattern: `${run}/actions`,
    example: `${sampleNamespace}/workflows/activityShapes/runs/:runId/actions`,
    notes: {
      question: 'What can I do to this run, and what will it change?',
      audience: 'On-call responder',
      archetype: 'Flow, one action at a time',
      focal: 'The action you chose, its preview, and its confirmation',
      reads: ['workflow.reset-points', 'workflow.reset-plan', 'plan.prepare', 'plan.show', 'history.export', 'history.export-diagnostic', 'task-queue.section'],
      live: [],
      commands: ['plan.apply', 'workflow.apply-reset-plan', 'workflow.request-cancellation', 'workflow.terminate', 'workflow.reset', 'workflow.pause', 'workflow.resume', 'workflow.change-priority', 'workflow.change-version', 'workflow.delete'],
      states: ['A plan that expired before you applied it', 'A plan rejected because the run changed after review', 'A host that requires review, so the direct command is not offered', 'An action your server does not support, shown disabled with the reason', 'An action you are not allowed, shown disabled with the reason', 'An unknown outcome, which blocks a retry until reconciled', 'A version move to a build whose code may not replay this history', 'A one-time override that has already cleared itself by the time you look', 'No worker on the target build, so a one-time move cannot be observed yet', 'No worker polling at all: cancellation recorded but not yet acted on', 'An action held back by a capability result', 'There is no empty state: Reset and Export are offered to every run, so the list is never empty'],
      leadsTo: 'The new run after a reset, the deployment version, and the command journal',
    },
  },
  {
    id: 'standalone-activity',
    level: 'namespace', parent: 'executions', reachedFrom: 'Executions', shape: 'detail',
    label: 'Standalone activity',
    pattern: `${namespace}/activities/:activityId/runs/:runId`,
    example: `${sampleNamespace}/activities/resize-image-42/runs/:runId`,
    notes: {
      question: 'Is this activity done, and if not, what is it doing?',
      audience: 'Developer',
      archetype: 'Detail with inspector',
      focal: 'The status sentence and its attempts',
      reads: ['standalone-activity.describe'],
      live: ['standalone-activity.result'],
      commands: ['plan.prepare', 'plan.show', 'plan.apply', 'standalone-activity.cancel', 'standalone-activity.terminate', 'standalone-activity.pause', 'standalone-activity.resume', 'standalone-activity.reset', 'standalone-activity.update-options', 'standalone-activity.delete'],
      states: ['The server does not enable standalone activities, so the page says so'],
      leadsTo: 'Its task queue',
    },
  },
  {
    id: 'standalone-nexus',
    level: 'namespace', parent: 'executions', reachedFrom: 'Executions, or a Nexus endpoint', shape: 'detail',
    label: 'Standalone Nexus operation',
    pattern: `${namespace}/nexus-operations/:operationId/runs/:runId`,
    example: `${sampleNamespace}/nexus-operations/charge-7781/runs/:runId`,
    notes: {
      question: 'Did this Nexus call finish, and where did it go?',
      audience: 'Developer',
      archetype: 'Detail with inspector',
      focal: 'The status sentence and the callback',
      reads: ['standalone-nexus.describe'],
      live: ['standalone-nexus.result'],
      commands: ['plan.prepare', 'plan.show', 'plan.apply', 'standalone-nexus.cancel', 'standalone-nexus.terminate', 'standalone-nexus.delete'],
      states: ['Standalone Nexus is gated separately and may be disabled'],
      leadsTo: 'The endpoint, and the namespace and task queue that handle it',
    },
  },
  {
    id: 'schedules',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Schedules',
    pattern: `${namespace}/schedules/:scheduleId`,
    example: `${sampleNamespace}/schedules/nightly-reconcile`,
    notes: {
      question: 'What runs on a schedule, and did it run?',
      audience: 'Platform operator',
      archetype: 'Collection, with a detail page per schedule',
      focal: 'The schedule list, then one schedule\'s recent actions',
      reads: ['schedule.list', 'schedule.count', 'schedule.describe', 'schedule.matching-times'],
      live: [],
      commands: ['schedule.create', 'schedule.update', 'schedule.patch', 'schedule.delete', 'plan.prepare', 'plan.show', 'plan.apply'],
      states: ['An update rejected because the conflict token is stale', 'A backfill plan whose action times are an estimate', 'A backfill still applying', 'An action held back by a capability result'],
      leadsTo: 'The runs each action started, every run it started in Executions, and its task queue',
    },
  },
  {
    id: 'task-queues',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Task queues',
    pattern: `${namespace}/task-queues`,
    example: `${sampleNamespace}/task-queues`,
    notes: {
      question: 'Which task queues have work, and is anything polling them?',
      audience: 'Platform operator',
      archetype: 'Collection, with a detail page per queue',
      focal: 'The queue list, stuck queues first',
      reads: ['worker.list', 'task-queue.section'],
      live: [],
      commands: [],
      states: ['The server cannot list queues, so the list is the queues the worker registry and recent runs name', 'A queue with tasks and no pollers', 'No queues yet'],
      leadsTo: 'One task queue',
    },
  },
  {
    id: 'task-queue',
    level: 'namespace', parent: 'task-queues', reachedFrom: 'Task queues, a worker, or a link from a run', shape: 'detail',
    label: 'Task queue',
    pattern: `${namespace}/task-queues/:taskQueue/:taskType`,
    example: `${sampleNamespace}/task-queues/orders/workflow`,
    notes: {
      question: 'Are workers keeping up with this queue?',
      audience: 'Platform operator',
      archetype: 'Detail',
      focal: 'The backlog, with whether anything is polling',
      reads: ['task-queue.section', 'task-queue.partitions', 'task-queue.diagnose', 'task-queue.telemetry'],
      live: [],
      commands: ['task-queue.change-configuration', 'worker-fleet.prepare', 'worker-fleet.apply'],
      states: ['Statistics the server did not report, which are not shown as zero', 'Queues cannot be listed, so you arrive from a run, a worker, or a deployment'],
      leadsTo: 'Workers, the deployment version it routes to',
    },
  },
  {
    id: 'workers',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Workers',
    pattern: `${namespace}/workers/:workerInstanceKey`,
    example: `${sampleNamespace}/workers/:workerInstanceKey`,
    notes: {
      question: 'Which workers are alive, and what are they doing?',
      audience: 'Platform operator',
      archetype: 'Collection, with a detail page per worker',
      focal: 'The worker list, unhealthy first',
      reads: ['worker.list', 'worker.count', 'worker.describe'],
      live: [],
      commands: ['worker.update-configuration'],
      states: ['A worker whose heartbeat stopped', 'A server without the worker registry'],
      leadsTo: 'The task queues each worker polls, and the deployment version of its build',
    },
  },
  {
    id: 'deployment-list',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Deployments',
    pattern: `${namespace}/deployments`,
    example: `${sampleNamespace}/deployments`,
    notes: {
      question: 'Which worker deployments exist, and which version is current?',
      audience: 'Platform operator',
      archetype: 'Collection, with a detail page per deployment',
      focal: 'The deployment list',
      reads: ['deployment.list'],
      live: [],
      commands: ['deployment.create'],
      states: ['A server without Worker Versioning', 'A deployment ramping a new version', 'No deployments yet'],
      leadsTo: 'One deployment and its versions',
    },
  },
  {
    id: 'deployments',
    level: 'namespace', parent: 'deployment-list', reachedFrom: 'Deployments, or a build link from a worker or task queue', shape: 'detail',
    label: 'Deployment',
    pattern: `${namespace}/deployments/:deploymentName/versions/:buildId`,
    example: `${sampleNamespace}/deployments/orders/versions/2026.11.20`,
    notes: {
      question: 'Is this rollout safe to finish?',
      audience: 'Platform operator',
      archetype: 'Flow',
      focal: 'The current rollout step and its one decision',
      reads: ['deployment.list', 'deployment.describe', 'deployment.describe-version'],
      live: [],
      commands: ['plan.prepare', 'plan.show', 'plan.apply', 'deployment.create', 'deployment.create-version', 'deployment.set-ramping', 'deployment.set-current', 'deployment.set-manager', 'deployment.update-version-metadata', 'deployment.delete-version', 'deployment.delete'],
      states: ['A write rejected because the conflict token is stale', 'A version still draining, which cannot be deleted yet', 'A deployment managed by another identity', 'A pinned-run count that lags because it comes from Visibility', 'An action held back by a capability result'],
      leadsTo: 'Task queues, and the runs pinned to each version',
    },
  },
  {
    id: 'batches',
    level: 'namespace', menu: true, shape: 'collection',
    label: 'Batches',
    pattern: `${namespace}/batches/:jobId`,
    example: `${sampleNamespace}/batches/terminate-stuck-approvals`,
    notes: {
      question: 'Did my bulk change work on every target?',
      audience: 'On-call responder',
      archetype: 'Collection, with a detail page per batch',
      focal: 'The running batch and its progress',
      reads: ['batch.list', 'batch.describe', 'receipt.inspect-write', 'receipt.reconcile'],
      live: [],
      commands: ['plan.prepare', 'plan.show', 'plan.apply', 'batch.start', 'batch.stop'],
      states: ['A query too large to freeze, which must be narrowed or reviewed live', 'A frozen query that selected no runs', 'Targets the server omits from the description', 'A stop that is acknowledged but not yet effective', 'A repeated write is refused until it is reconciled', 'No receipt store'],
      leadsTo: 'The runs each batch targeted',
    },
  },
  {
    id: 'namespace-settings',
    level: 'namespace', menu: true, shape: 'detail',
    label: 'Namespace settings',
    pattern: `${namespace}/settings`,
    example: `${sampleNamespace}/settings`,
    notes: {
      question: 'How is this namespace configured?',
      audience: 'Administrator',
      archetype: 'Detail, as a settings list',
      focal: 'The setting you are changing',
      reads: ['namespace.describe', 'namespace.search-attributes', 'server.index-search-attributes', 'workflow-rule.list', 'workflow-rule.describe'],
      live: [],
      commands: ['namespace.update', 'namespace.add-search-attributes', 'namespace.remove-search-attributes', 'workflow-rule.create', 'workflow-rule.delete', 'workflow-rule.trigger', 'plan.prepare', 'plan.show', 'plan.apply'],
      states: ['A Search Attribute whose type the server reports as unknown', 'A change that needs an operator grant', 'Manually triggering a rule, which the pinned server rejects as unsupported', 'An action held back by a capability result'],
      leadsTo: 'Nothing: settings are a leaf',
    },
  },
  {
    id: 'domain-view',
    level: 'namespace', parent: 'executions', reachedFrom: 'A link from Executions or Project status', shape: 'detail',
    label: 'Domain view',
    pattern: `${namespace}/workflow-types/:workflowType`,
    example: `${sampleNamespace}/workflow-types/order`,
    notes: {
      question: 'Which orders need my decision?',
      audience: 'Domain user',
      archetype: 'Queue',
      focal: 'The order at the head of the queue and its decision buttons',
      reads: ['workflow.search', 'workflow.query'],
      live: ['workflow-stream.poll'],
      commands: ['workflow.signal', 'workflow.update'],
      states: ['A decision another person made first', 'A workflow type with no registered contract, which has no domain view'],
      leadsTo: 'The run behind each order',
    },
  },
];

export const routeById = new Map(routes.map((route) => [route.id, route]));
export const runTabs = ['run-now', 'run-history', 'run-failure', 'run-messages', 'run-payloads', 'run-actions'];

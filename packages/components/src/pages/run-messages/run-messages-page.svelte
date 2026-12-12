<script lang="ts">
  // What can be sent to a run: a Query, a Signal or an Update. One composer serves every source of
  // handlers (the project manifest, the worker's own metadata, or a typed name), and the page says
  // where its list came from. Reads: `application.describe`, `workflow.metadata`,
  // `task-queue.section` and the run's own description. A Query is a read; a Signal and an Update are
  // commands sent through the host, and a message the checks refuse sends no request at all.
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import type { WorkflowExecution } from 'sempiternal-web';
  import { getRunContext } from '../../components/run/run-reading.svelte.js';
  import ReadFailure from '../../components/read-failure.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { capabilityCopy } from '../../lib/capability.js';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { contractOf } from '../domain-view/lib/contract.js';
  import MessagesLoaded from './components/messages-loaded.svelte';
  import MessagesLoading from './components/messages-loading.svelte';
  import { handlersOfMetadata } from './lib/handlers.js';
  import { presenceOfExplanation, queueOf, workersOf } from './lib/presence.js';
  import {
    noManifestCodes,
    sourceOf,
    type ApplicationReading,
    type FormSource,
    type MetadataState,
  } from './lib/source.js';
  import {
    describeApplication,
    readMetadata,
    readQueueSection,
    signalWorkflow,
    updateWorkflow,
  } from './operations.js';

  const run = getRunContext();
  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;

  const reading = $derived(run().reading);
  const data = $derived(reading.result?.data);
  const runState = $derived(run().state);
  const description = $derived(data?.description);
  const closed = $derived(runState?.phase === 'closed');

  const execution = $derived<WorkflowExecution>({
    kind: 'workflow-execution',
    connectionId: scope().connectionId,
    namespace: scope().namespace ?? '',
    workflowId: run().workflowId,
    runId: run().runId,
  });
  const linkTarget = $derived({
    connectionId: execution.connectionId,
    namespace: execution.namespace,
    workflowId: execution.workflowId,
    runId: execution.runId,
  });
  const historyHref = $derived(
    resolveLink(host().links, 'run-history', linkTarget),
  );
  const journalHref = $derived(
    resolveLink(host().links, 'command-journal', {
      connectionId: execution.connectionId,
    }),
  );

  // Every send is recorded in this tab's command history, which is what the journal shows.
  const commands = createCommandOperation({ transport, scope });
  $effect(() => () => commands.dispose());

  // The manifest the host declares, if it has one: names, kinds and a schema for each argument.
  const application = createReadOperation({
    operation: describeApplication,
    transport,
    scope,
    readInput: () => ({ namespace: scope().namespace ?? '' }),
  });
  $effect(() => application.activate());
  const workflowType = $derived(description?.workflowType);
  // The domain view is where a type's decisions are made in bulk, so a run whose type registers its
  // contract links to it. No manifest, a type without a contract, or a failed read draws no link.
  const domainViewHref = $derived.by(() => {
    const declared = application.result?.data;
    if (declared === undefined || workflowType === undefined) return undefined;
    return contractOf(declared.workflows, execution.namespace, workflowType) ===
      undefined
      ? undefined
      : resolveLink(host().links, 'domain-view', {
          connectionId: execution.connectionId,
          namespace: execution.namespace,
          workflowType,
        });
  });
  const applicationReading = $derived.by<ApplicationReading>(() => {
    const declared = application.result?.data;
    if (declared !== undefined) {
      if (workflowType === undefined) return { state: 'waiting' };
      const workflow = declared.workflows.find(
        (item) => item.workflowType === workflowType,
      );
      return workflow === undefined
        ? { state: 'undeclared' }
        : {
            state: 'declared',
            source: declared.source,
            revision: declared.revision,
            workflow,
          };
    }
    const failure = application.initialError;
    if (failure === undefined) return { state: 'waiting' };
    return noManifestCodes.includes(failure.code)
      ? { state: 'undeclared' }
      : { state: 'unreadable', code: failure.code, message: failure.message };
  });
  const manifestFailure = $derived(
    applicationReading.state === 'unreadable'
      ? { code: applicationReading.code, message: applicationReading.message }
      : undefined,
  );

  // Whether a worker polls the queue: the frame's explanation says for an open run, and the queue's
  // own pollers say for a run it did not explain.
  const explained = $derived(
    data === undefined ? undefined : presenceOfExplanation(data.explain),
  );
  const queue = $derived(
    explained?.taskQueue ??
      (description === undefined ? undefined : queueOf(description)),
  );
  const wantsPollers = $derived(
    data !== undefined && explained === undefined && queue !== undefined,
  );
  const pollers = createReadOperation({
    operation: readQueueSection,
    transport,
    scope,
    readInput: () => ({
      queue: {
        kind: 'task-queue' as const,
        connectionId: scope().connectionId,
        namespace: scope().namespace ?? '',
        taskQueue: queue ?? '',
        taskType: 'workflow' as const,
      },
      section: 'pollers' as const,
    }),
    enabled: () => wantsPollers,
  });
  $effect(() => pollers.activate());
  // A read that is held back is not started by being enabled later, so the page starts it.
  $effect(() => {
    if (wantsPollers)
      untrack(() => void pollers.refresh().catch(() => undefined));
  });
  const presence = $derived.by(() => {
    if (explained !== undefined) return explained;
    const section = pollers.result;
    if (section === undefined || queue === undefined) return undefined;
    return section.data.section === 'pollers'
      ? {
          taskQueue: queue,
          recentPollers: section.data.pollers.length,
          observedAt: section.receivedAt,
        }
      : undefined;
  });
  const workers = $derived(workersOf(presence));
  const presenceSettled = $derived(
    data !== undefined &&
      (explained !== undefined ||
        queue === undefined ||
        pollers.result !== undefined ||
        pollers.initialError !== undefined),
  );

  // Without a manifest, the worker's own metadata names the handlers, if a worker is there to ask.
  const wantsMetadata = $derived(
    applicationReading.state !== 'waiting' &&
      applicationReading.state !== 'declared' &&
      presenceSettled &&
      workers !== 'none',
  );
  const metadata = createReadOperation({
    operation: readMetadata,
    transport,
    scope,
    readInput: () => ({ execution }),
    enabled: () => wantsMetadata,
  });
  $effect(() => metadata.activate());
  $effect(() => {
    if (wantsMetadata)
      untrack(() => void metadata.refresh().catch(() => undefined));
  });
  const metadataState = $derived.by<MetadataState>(() => {
    if (applicationReading.state === 'declared') return { state: 'not-needed' };
    if (applicationReading.state === 'waiting' || !presenceSettled)
      return { state: 'waiting' };
    if (workers === 'none') return { state: 'no-worker' };
    const answer = metadata.result?.data;
    if (answer !== undefined)
      return answer.state === 'rejected'
        ? { state: 'rejected' }
        : { state: 'observed', handlers: handlersOfMetadata(answer.result) };
    const failure = metadata.initialError;
    return failure === undefined
      ? { state: 'waiting' }
      : { state: 'failed', code: failure.code, message: failure.message };
  });
  const source = $derived(sourceOf(applicationReading, metadataState));

  // Whether the host lets this person send the call, asked for the exact call. A call that is held
  // back says why beside the button, in place of a button that fails.
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () => [
      {
        operation: signalWorkflow.descriptor.id,
        input: {
          execution,
          requestId: 'capability-check',
          name: 'message',
          arguments: { encoding: 'application', values: [] },
        },
      },
      {
        operation: updateWorkflow.descriptor.id,
        input: {
          execution,
          updateId: 'capability-check',
          name: 'message',
          arguments: { encoding: 'application', values: [] },
          waitFor: 'accepted',
        },
      },
    ],
  });
  $effect(() => capabilities.resource.activate());
  const capabilitiesSettled = $derived(
    capabilities.resource.result !== undefined ||
      capabilities.resource.initialError !== undefined,
  );
  const blocked = (kind: 'signal' | 'update') => {
    const verdict = capabilities.verdict(
      kind === 'signal'
        ? signalWorkflow.descriptor.id
        : updateWorkflow.descriptor.id,
    );
    return verdict !== undefined && capabilityCopy[verdict.kind].blocks
      ? verdict.kind
      : undefined;
  };

  const ready = $derived(
    data !== undefined &&
      runState !== undefined &&
      presenceSettled &&
      source !== undefined &&
      capabilitiesSettled,
  );
  // Once a run's composer is drawn it stays drawn: a read that starts again afterwards (a run that
  // closes starts reading its queue, a focus refresh) must not unmount it, which would lose a
  // message in flight and the result of the last one.
  let kept = $state.raw<{ runId: string; source: FormSource } | undefined>();
  $effect(() => {
    const current = source;
    const runId = execution.runId;
    if (ready && current !== undefined) kept = { runId, source: current };
  });
  const loadedSource = $derived(
    ready && source !== undefined
      ? source
      : kept?.runId === execution.runId
        ? kept.source
        : undefined,
  );
</script>

{#if reading.initialError}
  <ReadFailure
    error={reading.initialError}
    heading="The run"
    onretry={() => void reading.refresh().catch(() => undefined)}
  />
{:else if loadedSource !== undefined}
  {#key execution.runId}
    <MessagesLoaded
      {execution}
      {closed}
      {workers}
      {presence}
      source={loadedSource}
      {queue}
      {manifestFailure}
      {domainViewHref}
      {blocked}
      {commands}
      {journalHref}
      {historyHref}
    />
  {/key}
{:else}
  {#key closed}
    <MessagesLoading
      {execution}
      {closed}
      {workers}
      {presence}
      {source}
      {queue}
      {commands}
    />
  {/key}
{/if}

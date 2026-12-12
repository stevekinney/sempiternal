// What the Actions tab reads and what it can do, in one place the panels share. The run comes from
// the frame (`getRunContext`), so the header, the tabs and this page cannot disagree about whether
// the run is open or paused. Everything else is read here: the host's word on each call, the reset
// points, the History the reset's consequences come from, and the builds a version change can name.
// A command refreshes the run, and the page never goes back to its placeholder when it does.
import { createContext, untrack } from 'svelte';
import { createHistoryResource } from 'temporal-svelte';
import type {
  HistoryEvent,
  OperationError,
  OperationTransport,
  WorkflowExecution,
} from 'sempiternal-web';
import { TemporalOperationError } from 'sempiternal-web';
import type { TemporalUiHost } from '../../host/types.js';
import { resolveLink } from '../../host/links.js';
import type { RunContext } from '../../components/run/run-reading.svelte.js';
import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
import { resetRunIdOf, versioningOf } from '../../lib/run/run-versioning.js';
import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
import { createCommandOperation } from '../../resources/command-operation.svelte.js';
import { createReadOperation } from '../../resources/read-operation.svelte.js';
import {
  heldBy,
  isActionId,
  operationOf,
  proposedCalls,
  requestReason,
  rowsOf,
  type ActionId,
  type ActionRow,
} from './lib/actions.js';
import { saveJson, type SavedFile } from './lib/download.js';
import { effectsOf, lookupEvent, type Lookup } from './lib/reset.js';
import { newRequestId } from './lib/request-id.js';
import {
  needsBuild,
  overrideOf,
  pollerBuild,
  previewOf,
  showsOverride,
  type OverrideType,
} from './lib/version.js';
import {
  changeVersion,
  describeDeployment,
  exportDiagnosticHistory,
  exportHistory,
  pauseWorkflow,
  readQueueSection,
  resumeWorkflow,
} from './operations.js';
import { createPipeline } from './resources/pipeline.svelte.js';
import { createResetPoints } from './resources/reset-points.svelte.js';

export type ReviewedAction = 'reset' | 'cancel' | 'terminate' | 'delete';

export type Review = {
  action: ReviewedAction;
  /** Made once when the review opened, so a plan and a direct call carry the same id. */
  requestId: string;
  /** The reset point the review was opened for. */
  boundaryEventId?: string;
  /** How the run stood when the review opened: a review says what was reviewed, not what is true now. */
  reviewed: {
    closed: boolean;
    paused: boolean;
    workers: 'polling' | 'none' | 'unknown';
  };
};

export type ExportKind = 'replay' | 'redacted';
export type ExportState =
  | { kind: ExportKind; state: 'working' }
  | { kind: ExportKind; state: 'done'; file: SavedFile }
  | { kind: ExportKind; state: 'failed'; error: OperationError };

/** The History is read to its end, or to twenty pages of 500 events. */
const historyPages = 20;

export function createActionsModel(options: {
  run: () => RunContext;
  transport: () => OperationTransport;
  host: () => TemporalUiHost;
}) {
  const { run, transport, host } = options;
  const scope = () => host().scope;

  const reading = $derived(run().reading);
  const data = $derived(reading.result?.data);
  const description = $derived(data?.description);
  const state = $derived(run().state);
  const closed = $derived(state?.phase === 'closed');
  const paused = $derived(state?.phase === 'open' && state.status === 'paused');
  const workers = $derived(state?.phase === 'open' ? state.workers : 'unknown');
  const queue = $derived(state?.phase === 'open' ? state.queue : undefined);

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
  const journalHref = $derived(
    resolveLink(host().links, 'command-journal', {
      connectionId: execution.connectionId,
    }),
  );
  const runHref = (runId: string) =>
    resolveLink(host().links, 'run-now', { ...linkTarget, runId });

  /** Reads the run again, for the header and every tab. A read that fails leaves what was read. */
  const refreshRun = () => reading.refresh().catch(() => undefined);
  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: () => void refreshRun(),
  });

  // What the host says about each action's exact call.
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () => proposedCalls(execution),
  });
  const capabilitiesSettled = $derived(
    capabilities.resource.result !== undefined ||
      capabilities.resource.initialError !== undefined,
  );
  const kindOf = (operation: string | undefined): CapabilityKind | undefined =>
    operation === undefined ? undefined : capabilities.verdict(operation)?.kind;

  // The rows, each with the reason the connection holds it back (only a row the run's state allows
  // is held back: a row this run cannot take says only that, once).
  const rows = $derived<(ActionRow & { held: CapabilityKind | null })[]>(
    rowsOf({ closed, paused }).map((row) => ({
      ...row,
      held: row.available
        ? heldBy(kindOf(operationOf(row.id, paused)), row.id)
        : null,
    })),
  );
  const requested = $derived(host().search.get('action'));
  const chosenId = $derived<ActionId>(
    isActionId(requested) ? requested : 'reset',
  );
  const chosen = $derived(rows.find((row) => row.id === chosenId) ?? rows[0]!);
  const choose = (id: ActionId) => host().setSearch({ action: id });
  const panelOperation = $derived(operationOf(chosenId, paused));
  const panelKind = $derived(kindOf(panelOperation));
  // Replay export is held back where the host says so, such as a host with no replay metadata.
  const replayHeld = $derived.by<CapabilityKind | null>(() => {
    const kind = kindOf(exportHistory.descriptor.id);
    return kind !== undefined && capabilityCopy[kind].blocks ? kind : null;
  });

  // The History, for what a reset runs again and for the lookup of an Event ID.
  const history = createHistoryResource({
    transport,
    readExecution: () => execution,
    pageSize: 500,
    // Every page the model reads is kept, or the start of a long run would be dropped unseen.
    retention: historyPages * 500,
  });
  const historyIndex = $derived(history.read.result?.data);
  let pagesRead = 0;
  // Each run the model is kept across gets its own page budget.
  let budgetRun = untrack(() => execution.runId);
  $effect(() => {
    const id = execution.runId;
    untrack(() => {
      if (id === budgetRun) return;
      budgetRun = id;
      pagesRead = 0;
    });
  });
  $effect(() => {
    const loaded = historyIndex;
    if (loaded === undefined) return;
    untrack(() => {
      if (loaded.cursor !== undefined && pagesRead < historyPages) {
        pagesRead += 1;
        void history.loadMore().catch(() => undefined);
      }
    });
  });
  const historyEvents = $derived<readonly HistoryEvent[]>(
    historyIndex?.events ?? [],
  );
  const historyFailure = $derived<OperationError | undefined>(
    history.read.initialError ?? history.paginationError,
  );
  const historyComplete = $derived(
    historyIndex !== undefined &&
      historyIndex.cursor === undefined &&
      !historyIndex.truncated &&
      historyFailure === undefined,
  );
  const historySettled = $derived(
    historyFailure !== undefined ||
      (historyIndex !== undefined &&
        (historyIndex.cursor === undefined || pagesRead >= historyPages)),
  );

  // Reset points, ten events at a time, and the one chosen.
  const points = createResetPoints({ transport, execution: () => execution });
  let eventId = $state(untrack(() => host().search.get('event') ?? ''));
  const point = $derived(
    points.points.find((item) => item.boundary.eventId === eventId),
  );
  // The reset point the address names (`?event=`) is kept until the points are read, reached when it
  // is on a later page, and replaced by the first point when the host lists no such point.
  $effect(() => {
    const ready = points.points;
    const settled = points.settled;
    untrack(() => {
      if (!settled || ready.some((item) => item.boundary.eventId === eventId))
        return;
      const wanted = eventId;
      const first = () => {
        if (!points.points.some((item) => item.boundary.eventId === eventId))
          eventId = points.points[0]?.boundary.eventId ?? '';
      };
      if (wanted === '' || !points.hasMore) first();
      else void points.reach(wanted).then(first);
    });
  });
  const effects = $derived(
    point === undefined
      ? undefined
      : effectsOf(point.boundary.eventId, historyEvents),
  );
  let lookup = $state('');
  let lookupResult = $state.raw<Lookup | undefined>();
  async function checkEvent() {
    const result = lookupEvent(lookup, historyEvents, historyComplete);
    lookupResult = result;
    if (!result.ok) return;
    await points.reach(result.eventId);
    if (points.points.some((item) => item.boundary.eventId === result.eventId))
      eventId = result.eventId;
    else
      lookupResult = {
        ok: false,
        text: `Event #${result.eventId} could not be reached in the reset points this run lists.`,
      };
  }

  // The reviewed actions: one review is open at a time, and it stays open through the change its own
  // apply makes to the run (a terminate closes the run it is reviewing).
  let review = $state.raw<Review | undefined>();
  const openReview = (action: ReviewedAction) => {
    review = {
      action,
      requestId: newRequestId(),
      reviewed: { closed, paused, workers },
      ...(action === 'reset' && point !== undefined
        ? { boundaryEventId: point.boundary.eventId }
        : {}),
    };
  };
  const closeReview = () => (review = undefined);
  // A review belongs to one run: another run's page starts with none open.
  let reviewedRun = untrack(() => run().runId);
  $effect(() => {
    const id = run().runId;
    untrack(() => {
      if (id === reviewedRun) return;
      reviewedRun = id;
      review = undefined;
    });
  });

  // Worker versions: the deployment the run reports, its builds, and who polls which build.
  const versioning = $derived(
    description === undefined ? undefined : versioningOf(description),
  );
  const open = $derived(state?.phase === 'open');
  const wantsBuilds = $derived(open && versioning?.deployment !== undefined);
  const deployment = createReadOperation({
    operation: describeDeployment,
    transport,
    scope,
    readInput: () => ({
      namespace: scope().namespace ?? '',
      deployment: versioning?.deployment ?? '',
    }),
    enabled: () => wantsBuilds,
  });
  const wantsPollers = $derived(open && queue !== undefined);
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
  const buildsSettled = $derived(
    !wantsBuilds ||
      deployment.result !== undefined ||
      deployment.initialError !== undefined,
  );
  const pollersSettled = $derived(
    !wantsPollers ||
      pollers.result !== undefined ||
      pollers.initialError !== undefined,
  );
  const builds = $derived(
    (deployment.result?.data.workerDeploymentInfo.versionSummaries ?? [])
      .filter((item) => item.status !== 'drained')
      .map((item) => ({
        build: item.deploymentVersion.buildId,
        status: item.status,
      })),
  );
  const currentBuild = $derived.by(() => {
    const routing = deployment.result?.data.routing.current;
    return routing?.type === 'version' ? routing.buildId : undefined;
  });
  // Who polls which build is known only when the queue's pollers were read and say which build each
  // is on. A read that failed, or pollers whose records name no build, say nothing about a build,
  // and the page says so and does not call a build unpolled.
  const pollerBuilds = $derived.by<
    { known: false } | { known: true; builds: string[] }
  >(() => {
    const section = pollers.result?.data;
    if (section === undefined || section.section !== 'pollers')
      return { known: false };
    const named = section.pollers.flatMap((poller) => {
      const build = pollerBuild(poller.observation);
      return build === undefined ? [] : [build];
    });
    return section.pollers.length > 0 && named.length === 0
      ? { known: false }
      : { known: true, builds: named };
  });
  const workersOn = (build: string): number | undefined =>
    pollerBuilds.known
      ? pollerBuilds.builds.filter((item) => item === build).length
      : undefined;

  let overrideType = $state<OverrideType>('one-time');
  let chosenBuild = $state('');
  $effect(() => {
    const names = builds.map((item) => item.build);
    untrack(() => {
      if (!names.includes(chosenBuild))
        chosenBuild =
          builds.find((item) => item.build !== versioning?.buildId)?.build ??
          names[0] ??
          '';
    });
  });
  const buildChosen = $derived(
    needsBuild(overrideType) && chosenBuild !== '' ? chosenBuild : undefined,
  );
  const preview = $derived(
    versioning === undefined
      ? undefined
      : previewOf(overrideType, buildChosen, versioning, currentBuild),
  );
  const changesBuild = $derived(
    preview?.next !== undefined && preview.next !== versioning?.buildId,
  );
  /** Whether a worker polls the build the change moves to: said only when the pollers say which build each is on. */
  const targetPoll = $derived<'polled' | 'unpolled' | 'unknown'>(
    preview?.next === undefined || !pollerBuilds.known
      ? 'unknown'
      : pollerBuilds.builds.includes(preview.next)
        ? 'polled'
        : 'unpolled',
  );

  // A read that is held back is not started by being enabled later, so the page starts it.
  $effect(() => {
    if (wantsBuilds)
      untrack(() => void deployment.refresh().catch(() => undefined));
  });
  $effect(() => {
    if (wantsPollers)
      untrack(() => void pollers.refresh().catch(() => undefined));
  });
  $effect(() => {
    void execution;
    untrack(() => {
      if (scope().namespace !== undefined) void points.start();
    });
  });

  // The three direct commands, each with its steps.
  const versionPipeline = createPipeline({
    send: () => {
      const override = overrideOf(
        overrideType,
        versioning?.deployment,
        buildChosen,
      );
      if (override === undefined)
        throw new TemporalOperationError({
          code: 'INVALID_INPUT',
          operationId: changeVersion.descriptor.id,
          message: 'No build is chosen.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      return commands.run(
        changeVersion,
        { execution, override },
        changeVersion.reference({ execution, override }, transport().context),
      );
    },
    seen: async () => {
      await reading.refresh();
      const now = run().reading.result?.data.description;
      return (
        now !== undefined &&
        showsOverride(overrideType, buildChosen, versioningOf(now))
      );
    },
    canSee: () => overrideType !== 'one-time' || targetPoll !== 'unpolled',
  });
  const lifecycle = (verb: 'pause' | 'resume') => {
    const operation = verb === 'pause' ? pauseWorkflow : resumeWorkflow;
    return createPipeline({
      send: () => {
        const input = {
          execution,
          requestId: newRequestId(),
          reason: requestReason,
        };
        return commands.run(
          operation,
          input,
          operation.reference(input, transport().context),
        );
      },
      seen: async () => {
        await reading.refresh();
        const now = run().reading.result?.data.description?.status;
        return verb === 'pause' ? now === 'paused' : now !== 'paused';
      },
    });
  };
  const pausePipeline = lifecycle('pause');
  const resumePipeline = lifecycle('resume');
  /** The command last sent on the Pause row, whose steps stay on screen when the row turns into Resume. */
  let lastVerb = $state<'pause' | 'resume' | undefined>();
  const sendLifecycle = (verb: 'pause' | 'resume') => {
    lastVerb = verb;
    return (verb === 'pause' ? pausePipeline : resumePipeline).start();
  };
  // Choosing another override or build starts the version change over, unless its outcome is unknown.
  $effect(() => {
    void overrideType;
    void chosenBuild;
    untrack(() => versionPipeline.reset());
  });

  // Exports hand the viewer a file.
  let exporting = $state.raw<ExportState | undefined>();
  async function exportNow(kind: ExportKind) {
    if (exporting?.state === 'working') return;
    exporting = { kind, state: 'working' };
    try {
      const body =
        kind === 'replay'
          ? await transport().execute(exportHistory, { execution })
          : await transport().execute(exportDiagnosticHistory, { execution });
      const stem = `${execution.workflowId}-${execution.runId.slice(0, 8)}`;
      const file = saveJson(
        `${stem}-${kind === 'replay' ? 'history' : 'timeline'}.json`,
        body,
      );
      exporting = { kind, state: 'done', file };
    } catch (cause) {
      exporting = {
        kind,
        state: 'failed',
        error:
          cause instanceof TemporalOperationError
            ? cause.detail
            : {
                code: 'INTERNAL',
                operationId: exportHistory.descriptor.id,
                message: 'The request could not be completed.',
                retry: 'unknown',
                outcome: 'not-dispatched',
              },
      };
    }
  }

  const ready = $derived(
    description !== undefined &&
      state !== undefined &&
      capabilitiesSettled &&
      points.settled &&
      historySettled &&
      buildsSettled &&
      pollersSettled,
  );
  // Once the page is drawn it stays drawn: a read that starts again (a command refreshes the run, a
  // focus refresh) must not put the placeholder back over a review or a pipeline in flight.
  let kept = $state<string | undefined>();
  $effect(() => {
    const id = run().runId;
    if (ready) kept = id;
  });
  const drawn = $derived(ready || kept === run().runId);

  return {
    get execution() {
      return execution;
    },
    get description() {
      return description;
    },
    get closed() {
      return closed;
    },
    get paused() {
      return paused;
    },
    get workers() {
      return workers;
    },
    get queue() {
      return queue;
    },
    get drawn() {
      return drawn;
    },
    get journalHref() {
      return journalHref;
    },
    runHref,
    /** Reads the run again and says what it shows. */
    async readAgain() {
      try {
        await reading.refresh();
      } catch {
        return undefined;
      }
      return run().reading.result?.data.description;
    },
    get runGone() {
      return reading.refreshError?.code === 'NOT_FOUND';
    },
    /** The run a reset started, once Describe names it. */
    get newRunId() {
      return description === undefined ? undefined : resetRunIdOf(description);
    },
    get transport() {
      return transport;
    },
    commands,
    kindOf,
    get rows() {
      return rows;
    },
    get chosen() {
      return chosen;
    },
    choose,
    get panelOperation() {
      return panelOperation;
    },
    get panelKind() {
      return panelKind;
    },
    // Reset
    points,
    get eventId() {
      return eventId;
    },
    set eventId(value: string) {
      eventId = value;
    },
    get point() {
      return point;
    },
    get effects() {
      return effects;
    },
    get events() {
      return historyEvents;
    },
    get historyLength() {
      return historyEvents.length;
    },
    get historyFailure() {
      return historyFailure;
    },
    get historyComplete() {
      return historyComplete;
    },
    get lookup() {
      return lookup;
    },
    set lookup(value: string) {
      lookup = value;
      lookupResult = undefined;
    },
    get lookupResult() {
      return lookupResult;
    },
    checkEvent,
    // Reviews
    get review() {
      return review;
    },
    openReview,
    closeReview,
    // Version
    get versioning() {
      return versioning;
    },
    get builds() {
      return builds;
    },
    get buildsFailure() {
      return deployment.initialError;
    },
    get currentBuild() {
      return currentBuild;
    },
    workersOn,
    get overrideType() {
      return overrideType;
    },
    set overrideType(value: OverrideType) {
      overrideType = value;
    },
    get chosenBuild() {
      return chosenBuild;
    },
    set chosenBuild(value: string) {
      chosenBuild = value;
    },
    get preview() {
      return preview;
    },
    get changesBuild() {
      return changesBuild;
    },
    get targetPoll() {
      return targetPoll;
    },
    versionPipeline,
    // Pause and Resume
    pausePipeline,
    resumePipeline,
    get lastVerb() {
      return lastVerb;
    },
    sendLifecycle,
    // Exports
    get exporting() {
      return exporting;
    },
    get replayHeld() {
      return replayHeld;
    },
    exportNow,
    /** Starts the reads that are not started by being derived. Returns what stops them. */
    activate() {
      const stops = [
        capabilities.resource.activate(),
        history.activate(),
        deployment.activate(),
        pollers.activate(),
      ];
      return () => {
        for (const stop of stops) stop();
        points.dispose();
        versionPipeline.dispose();
        pausePipeline.dispose();
        resumePipeline.dispose();
        commands.dispose();
      };
    },
  };
}

export type ActionsModel = ReturnType<typeof createActionsModel>;

export const [getActionsModel, setActionsModel] = createContext<ActionsModel>();

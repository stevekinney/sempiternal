import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  dispatchWorkerActivity,
  evaluateWorkerFreshness,
  parseWorkerHeartbeatResponse,
  parseWorkerRegistrationRequest,
  parseWorkerRegistrationResponse,
  recheckRunningWorkerCandidate,
  type WorkerActivityAttempt,
  type WorkerActivityRequest,
  type WorkerAdapterContext,
  type WorkerAdmission,
  type WorkerAuthorityCheck,
  type WorkerCandidateIdentity,
  type WorkerCapability,
  type WorkerConnectionReference,
  type WorkerEligibilitySnapshot,
  type WorkerEngineAdapter,
  type WorkerHeartbeat,
  type WorkerHeartbeatResponse,
  type WorkerRefusal,
  type WorkerRefusalReason,
  type WorkerRegistrationRequest,
  type WorkerRegistrationResponse,
} from '@lostgradient/backchannel/worker-contracts';
import {
  ApplicationFailure,
  CancelledFailure,
  type Duration,
} from '@temporalio/common';
import type {
  ActivityInterceptorsFactory,
  NativeConnection,
  WorkerOptions,
} from '@temporalio/worker';

/** The receiver-side calls a host injects. Each one uses the host's own authentication. */
export type TemporalWorkerEnrollment = Readonly<{
  register(
    request: WorkerRegistrationRequest,
    context: Readonly<{ signal: AbortSignal }>,
  ): Promise<WorkerRegistrationResponse>;
  heartbeat(
    heartbeat: WorkerHeartbeat,
    context: Readonly<{ signal: AbortSignal }>,
  ): Promise<WorkerHeartbeatResponse>;
  /**
   * The receiver's current view, read before every Activity and while idle. A
   * read that throws grants nothing. Right after registration it refuses the
   * start. Later, once no read has succeeded for a whole freshness window, it
   * stops the Worker as `authority_unreadable`, whatever the heartbeats did.
   * Before then, a throwing read does not delay a `heartbeat_stale` stop.
   */
  readSnapshot(): WorkerEligibilitySnapshot;
}>;

/** What this process implements. Only public descriptors leave it. */
export type TemporalWorkerCapabilities = Readonly<{
  activities: Readonly<Record<string, (...arguments_: never[]) => unknown>>;
  capabilities?: readonly WorkerCapability[];
  connections?: WorkerRegistrationRequest['connections'];
}>;

export type TemporalWorkerAdapterOptions = Readonly<{
  connection: NativeConnection;
  namespace: string;
  taskQueue: string;
  principal: string;
  scope: string;
  installationId: string;
  bindingId: string;
  /** An opaque identifier, also sent to Temporal as the Worker identity. */
  workerId: string;
  deployment: WorkerRegistrationRequest['deployment'];
  /** The claimed concurrency. The receiver may lower it. */
  concurrency: number;
  /** How long a shutdown waits for running Activities before cancelling them. */
  shutdownGraceTime: Duration;
  enrollment: TemporalWorkerEnrollment;
  resolveCapabilities():
    TemporalWorkerCapabilities | Promise<TemporalWorkerCapabilities>;
}>;

export type TemporalWorkerStopReason =
  | 'requested'
  | 'worker_stopped'
  | 'worker_failed'
  | 'start_failed'
  | 'heartbeat_rejected'
  | 'invalid_heartbeat_response'
  | 'authority_unreadable'
  | WorkerRefusalReason;

export type TemporalWorkerStatus = Readonly<{
  /** `disconnected` takes no new task until Temporal answers again. */
  state: 'stopped' | 'starting' | 'ready' | 'disconnected' | 'draining';
  inFlight: number;
  stopReason?: TemporalWorkerStopReason;
  registration?: WorkerCandidateIdentity;
}>;

export type TemporalWorkerAttempt = Readonly<{
  /** Stable across retries of one Activity execution. */
  operationId: string;
  namespace: string;
  /** Absent for a standalone Activity. */
  workflowId?: string;
  /** The Workflow Run, or the Activity Run of a standalone Activity. */
  runId: string;
  activityName: string;
  /** Temporal's attempt number, starting at 1. */
  attemptNumber: number;
  /** Aborts on Temporal cancellation, `cancel`, or an expired drain deadline. */
  signal: AbortSignal;
  /**
   * Re-reads authority. Call it before a step that spends authority. A snapshot
   * that cannot be read answers `grant_revoked`, because the contract has no
   * reason for it.
   */
  currentAuthority(): WorkerAuthorityCheck;
}>;

export type TemporalWorkerErrorCode =
  | 'invalid_options'
  | 'invalid_capabilities'
  | 'registration_failed'
  | 'registration_rejected'
  | 'invalid_registration_response'
  | 'authority_lost'
  | 'worker_failed'
  | 'stopped'
  | 'not_polled'
  | 'unknown_registration';

/** A failure with a stable code. Its message never repeats an input value. */
export class TemporalWorkerError extends Error {
  readonly code: TemporalWorkerErrorCode;
  constructor(
    code: TemporalWorkerErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'TemporalWorkerError';
    this.code = code;
  }
}

export interface TemporalWorkerAdapter extends WorkerEngineAdapter {
  /** Registers, then polls. Resolves once an Activity poll is outstanding. */
  startWorker(): Promise<void>;
  /** Stops taking tasks and waits for running Activities. */
  stopWorker(): Promise<void>;
  /** The value the receiver should record for this Worker. */
  localPermission(): 'enabled' | 'disabled';
  status(): TemporalWorkerStatus;
  /** Resolves when the current Worker has stopped, for any reason. */
  untilStopped(): Promise<TemporalWorkerStatus>;
}

export type CustomerWorkerRuntime = Readonly<{
  createWorker(options: WorkerOptions): Promise<{
    run(): Promise<void>;
    shutdown(): void;
    getStatus(): { runState: string; hasOutstandingActivityPoll: boolean };
  }>;
  /** A monotonic clock in milliseconds. */
  now(): number;
  sdkVersion: string;
  /** How often readiness and authority are checked. */
  pollMilliseconds: number;
  /** Whether the Temporal service answers on the Worker's connection. */
  engineReachable(
    connection: NativeConnection,
    signal: AbortSignal,
  ): Promise<boolean>;
  /** How long to wait between those checks, and for each answer. */
  engineProbeMilliseconds: number;
}>;

type ActivityFunction = (...arguments_: unknown[]) => unknown;
type Registration = Extract<
  WorkerRegistrationResponse,
  { outcome: 'accepted' }
>;

type Session = {
  /** Aborts when the Worker should stop taking tasks. */
  stop: AbortController;
  /** Aborts once the Worker has stopped and released its pollers. */
  finished: AbortController;
  done: PromiseWithResolvers<void>;
  started?: Promise<void>;
  stopReason?: TemporalWorkerStopReason;
  ready: boolean;
  /** The last check of the Temporal connection was answered. */
  connected: boolean;
  /** Aborted to send a heartbeat without waiting for the interval. */
  announcement: AbortController;
  registration?: Registration;
  identity?: WorkerCandidateIdentity;
  functions: Map<string, ActivityFunction>;
  worker?: Awaited<ReturnType<CustomerWorkerRuntime['createWorker']>>;
  inFlight: number;
  sequence: number;
  /** When the last accepted registration or heartbeat was sent. */
  acceptedAt: number;
  /** When the receiver's snapshot was last read, or registration answered. */
  readAt: number;
  /** The receiver rejected a heartbeat, even if the snapshot has not caught up. */
  disowned: boolean;
  attempts: Map<string, Set<AbortController>>;
};

type PolledTask = {
  session: Session;
  execution: Pick<
    TemporalWorkerAttempt,
    'namespace' | 'workflowId' | 'runId' | 'activityName' | 'attemptNumber'
  >;
  controller: AbortController;
  temporalSignal: AbortSignal;
  run(): Promise<void>;
};

const attemptStorage = new AsyncLocalStorage<TemporalWorkerAttempt>();

/**
 * What this package's guard needs from an attempt beyond its public fields. The
 * owner is what the adapter was configured with, never something a task carried.
 */
export type CustomerAttemptAuthority = Readonly<{
  principal: string;
  scope: string;
  installationId: string;
  /**
   * Whether the Activity function has yet to settle. The attempt stays in the
   * async context of anything it left running, so that alone does not say.
   */
  running(): boolean;
  /** The running re-check, for the one connection an operation is bound to. */
  check(binding: {
    connection: Readonly<{
      reference: WorkerConnectionReference;
      revision: number;
    }>;
    billingIntent?: string;
  }):
    | WorkerAuthorityCheck
    | Readonly<{ ok: false; reason: 'authority_unreadable' }>;
}>;

const attemptAuthorities = new WeakMap<
  TemporalWorkerAttempt,
  CustomerAttemptAuthority
>();

export const customerAttemptAuthority = (attempt: TemporalWorkerAttempt) =>
  attemptAuthorities.get(attempt);

/** The attempt the calling Activity runs in, when this adapter started it. */
export function currentWorkerAttempt(): TemporalWorkerAttempt | undefined {
  return attemptStorage.getStore();
}

const drainReasons = new Set<TemporalWorkerStopReason>([
  'requested',
  'worker_stopped',
  'worker_draining',
]);

const refusalFailure = ({
  reason,
}: WorkerRefusal | Readonly<{ reason: 'authority_unreadable' }>) =>
  ApplicationFailure.retryable(
    `Worker refused the Activity: ${reason}`,
    'WorkerAdmissionRefused',
  );

/** Settle with `work`, or reject as soon as the signal aborts. */
export function abortable<Value>(
  work: () => Value | Promise<Value>,
  signal: AbortSignal,
): Promise<Value> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    void (async () => work())()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/** An error that only reports the abort, not an outcome of the Activity's. */
const isAbort = (error: unknown) =>
  error instanceof CancelledFailure ||
  (error instanceof Error && error.name === 'AbortError');

const pause = (milliseconds: number, signal: AbortSignal) =>
  delay(milliseconds, undefined, { signal }).catch(() => {});

export function createCustomerWorkerAdapter(
  options: TemporalWorkerAdapterOptions,
  runtime: CustomerWorkerRuntime,
): TemporalWorkerAdapter {
  if (options.shutdownGraceTime === undefined)
    throw new TemporalWorkerError(
      'invalid_options',
      'shutdownGraceTime is required',
    );
  const { enrollment, principal, scope, installationId, workerId } = options;
  const polled = new WeakMap<WorkerActivityAttempt, PolledTask>();
  let current: Session | undefined;
  let stops = 0;

  async function describeWorker() {
    let resolved: TemporalWorkerCapabilities;
    let functions: Map<string, ActivityFunction>;
    try {
      resolved = await options.resolveCapabilities();
      functions = new Map(
        Object.entries(resolved.activities) as [string, ActivityFunction][],
      );
    } catch {
      throw new TemporalWorkerError(
        'invalid_capabilities',
        'The local capability resolver failed',
      );
    }
    // The SDK runs an Activity named `default` for every unregistered name.
    if (
      functions.has('default') ||
      [...functions.values()].some((value) => typeof value !== 'function')
    )
      throw new TemporalWorkerError(
        'invalid_capabilities',
        'Every Activity needs a local function, and none can be named default',
      );
    const parsed = parseWorkerRegistrationRequest({
      version: 1,
      kind: 'worker-registration-request',
      installationId,
      bindingId: options.bindingId,
      workerId,
      engine: {
        kind: 'temporal',
        namespace: options.namespace,
        taskQueue: options.taskQueue,
      },
      runtime: { name: 'node', version: process.versions.node },
      sdkVersion: runtime.sdkVersion,
      deployment: options.deployment,
      activities: [...functions.keys()].sort(),
      concurrency: options.concurrency,
      capabilities: resolved.capabilities ?? [],
      connections: resolved.connections ?? [],
    });
    if (!parsed.ok)
      throw new TemporalWorkerError(
        'invalid_capabilities',
        `The Worker description is not publishable: ${parsed.issues
          .map(({ path, code }) => `${path.join('.')} ${code}`)
          .join(', ')}`,
      );
    return { request: parsed.value, functions };
  }

  function checkRegistration(
    response: unknown,
    request: WorkerRegistrationRequest,
  ): Registration {
    const invalid = (detail: string) =>
      new TemporalWorkerError(
        'invalid_registration_response',
        `The registration response was refused: ${detail}`,
      );
    const parsed = parseWorkerRegistrationResponse(response);
    if (!parsed.ok) throw invalid(parsed.issues.map((x) => x.code).join(', '));
    const { value } = parsed;
    if (value.outcome === 'rejected')
      throw new TemporalWorkerError(
        'registration_rejected',
        `Registration was rejected: ${value.code}`,
      );
    if (value.scope !== scope) throw invalid('scope');
    if (
      !value.acceptedActivities.length ||
      value.acceptedActivities.some(
        (name) => !request.activities.includes(name),
      )
    )
      throw invalid('acceptedActivities');
    if (value.concurrency > request.concurrency) throw invalid('concurrency');
    if (
      value.verifiedConnections.some(
        (accepted) =>
          !request.connections.some(
            ({ reference }) =>
              reference.scope === accepted.scope &&
              reference.id === accepted.id,
          ),
      )
    )
      throw invalid('verifiedConnections');
    return value;
  }

  const ownCandidate = (
    session: Session,
    record: WorkerEligibilitySnapshot['candidates'][number]['record'],
  ) =>
    record.workerId === session.identity?.workerId &&
    record.registrationId === session.identity.registrationId &&
    record.generation === session.identity.generation;

  const outsideWindow = (session: Session, since: number) =>
    runtime.now() - since >
    session.registration!.heartbeat.freshnessMilliseconds;

  /** No heartbeat was accepted within the window, by this process's clock. */
  const unheard = (session: Session) =>
    !!session.registration && outsideWindow(session, session.acceptedAt);

  /** A drain lets running work finish. Losing the registration does not. */
  const mayFinish = (session: Session) =>
    !session.disowned &&
    !unheard(session) &&
    (!session.stopReason || drainReasons.has(session.stopReason));

  /** The receiver's snapshot with the facts only this Worker knows. */
  function snapshotFor(
    session: Session,
    phase: 'admission' | 'running',
    unreadable?: () => void,
  ): WorkerEligibilitySnapshot {
    let snapshot: WorkerEligibilitySnapshot;
    try {
      snapshot = enrollment.readSnapshot();
      session.readAt = runtime.now();
      return {
        ...snapshot,
        candidates: snapshot.candidates.map((candidate) => {
          if (!ownCandidate(session, candidate.record)) return candidate;
          const permitted =
            phase === 'admission'
              ? candidate.localPermission === 'enabled' &&
                permission(session) === 'enabled'
              : mayFinish(session);
          return {
            ...candidate,
            inFlight: session.inFlight,
            localPermission: permitted ? 'enabled' : 'disabled',
          };
        }),
      };
    } catch {
      // An unreadable view grants nothing, and its error stays in this process.
      unreadable?.();
      return {
        now: 0,
        connections: [],
        candidates: [],
        grant: {
          principal,
          scope,
          revoked: true,
          activities: [],
          capabilities: [],
          connections: [],
          billingIntents: [],
        },
      };
    }
  }

  function authorityLoss(
    session: Session,
  ): TemporalWorkerStopReason | undefined {
    try {
      const { grant, candidates, now } = enrollment.readSnapshot();
      session.readAt = runtime.now();
      if (grant.revoked) return 'grant_revoked';
      if (grant.principal !== principal) return 'grant_principal_mismatch';
      if (grant.scope !== scope) return 'grant_scope_mismatch';
      const record = candidates.find((candidate) =>
        ownCandidate(session, candidate.record),
      )?.record;
      if (!record) return 'registration_missing';
      if (record.scope !== scope) return 'scope_changed';
      if (record.installationId !== installationId)
        return 'installation_changed';
      if (record.lifecycle === 'superseded') return 'generation_changed';
      if (record.lifecycle === 'removed') return 'worker_not_active';
      if (record.lifecycle === 'draining') return 'worker_draining';
      if (evaluateWorkerFreshness(record, now) !== 'fresh' || unheard(session))
        return 'heartbeat_stale';
      return undefined;
    } catch {
      return 'authority_unreadable';
    }
  }

  /** Why the Worker must stop now. One failed read of the snapshot is not why. */
  function stopCause(session: Session): TemporalWorkerStopReason | undefined {
    const reason = authorityLoss(session);
    if (reason !== 'authority_unreadable') return reason;
    if (outsideWindow(session, session.readAt)) return reason;
    return unheard(session) ? 'heartbeat_stale' : undefined;
  }

  /**
   * The SDK shuts its Worker down itself, on a process signal or an unexpected
   * error, and `run` settles only after running Activities do.
   */
  function observeWorker(session: Session) {
    const state = session.worker?.getStatus().runState;
    if (!state || state === 'INITIALIZED' || state === 'RUNNING') return;
    requestStop(
      session,
      state === 'FAILED' ? 'worker_failed' : 'worker_stopped',
    );
  }

  function permission(session: Session | undefined) {
    if (session) observeWorker(session);
    return session?.ready &&
      session.connected &&
      !session.stopReason &&
      !session.finished.signal.aborted
      ? ('enabled' as const)
      : ('disabled' as const);
  }

  function requestStop(session: Session, reason: TemporalWorkerStopReason) {
    if (session.stopReason || session.finished.signal.aborted) return;
    session.stopReason = reason;
    session.stop.abort();
    session.announcement.abort();
  }

  /**
   * `shutdown` throws unless the SDK Worker is running, and a plugin can delay
   * that well past `run`, so a stop waits for it.
   */
  async function shutDownWhenRunning(session: Session) {
    const { signal } = session.finished;
    const worker = session.worker!;
    while (!signal.aborted && worker.getStatus().runState === 'INITIALIZED')
      await pause(runtime.pollMilliseconds, signal);
    if (worker.getStatus().runState === 'RUNNING') worker.shutdown();
  }

  function finish(session: Session, reason: TemporalWorkerStopReason) {
    // A failure can follow the SDK's own shutdown, and it is the better reason.
    if (
      !session.stopReason ||
      (reason === 'worker_failed' && session.stopReason === 'worker_stopped')
    )
      session.stopReason = reason;
    session.stop.abort();
    session.finished.abort();
    session.done.resolve();
  }

  function halted(session: Session) {
    if (
      session.stopReason === 'requested' ||
      session.stopReason === 'worker_stopped'
    )
      return new TemporalWorkerError('stopped', 'The Worker was stopped');
    if (session.stopReason === 'worker_failed')
      return new TemporalWorkerError('worker_failed', 'The Worker failed');
    return new TemporalWorkerError(
      'authority_lost',
      `The Worker lost its authority: ${session.stopReason}`,
    );
  }

  async function watchAuthority(session: Session) {
    while (!session.stop.signal.aborted) {
      observeWorker(session);
      const reason = stopCause(session);
      if (reason) return requestStop(session, reason);
      await pause(runtime.pollMilliseconds, session.stop.signal);
    }
  }

  function setConnected(session: Session, connected: boolean) {
    if (session.connected === connected) return;
    session.connected = connected;
    session.announcement.abort();
  }

  /** The SDK has no event for a lost connection, so this asks the service. */
  async function watchConnection(session: Session) {
    const { signal } = session.stop;
    while (!signal.aborted) {
      await pause(runtime.engineProbeMilliseconds, signal);
      if (signal.aborted) return;
      let reachable = false;
      try {
        const bounded = AbortSignal.any([
          signal,
          AbortSignal.timeout(runtime.engineProbeMilliseconds),
        ]);
        reachable = await abortable(
          () => runtime.engineReachable(options.connection, bounded),
          bounded,
        );
      } catch {
        // A check that cannot answer is an unreachable service.
      }
      if (!signal.aborted) setConnected(session, reachable);
    }
  }

  function nextHeartbeat(session: Session): WorkerHeartbeat {
    observeWorker(session);
    return {
      version: 1,
      kind: 'worker-heartbeat',
      registrationId: session.identity!.registrationId,
      generation: session.identity!.generation,
      // Never reused, so a heartbeat whose response was lost cannot block the next.
      sequence: ++session.sequence,
      // `busy` also covers a Worker that cannot take a task yet, or for now.
      state: session.stopReason
        ? 'draining'
        : !session.ready ||
            !session.connected ||
            session.inFlight >= session.registration!.concurrency
          ? 'busy'
          : 'ready',
      inFlight: session.inFlight,
    };
  }

  async function reportLiveness(session: Session) {
    const { signal } = session.finished;
    const interval = session.registration!.heartbeat.intervalMilliseconds;
    while (!signal.aborted) {
      const sentAt = runtime.now();
      session.announcement = new AbortController();
      const announced = session.announcement.signal;
      try {
        const response = await abortable(
          () => enrollment.heartbeat(nextHeartbeat(session), { signal }),
          signal,
        );
        const parsed = parseWorkerHeartbeatResponse(response);
        if (!parsed.ok)
          return requestStop(session, 'invalid_heartbeat_response');
        if (parsed.value.outcome === 'accepted') session.acceptedAt = sentAt;
        // A stale sequence is a resent or overtaken report, not a refusal of
        // the registration. Every other code is.
        else if (parsed.value.code !== 'stale_sequence') {
          session.disowned = true;
          return requestStop(session, 'heartbeat_rejected');
        }
      } catch {
        // Unreachable is not refused. The freshness window decides.
      }
      // A change of state is reported at once.
      await pause(interval, AbortSignal.any([signal, announced]));
    }
  }

  function markReady(session: Session) {
    if (session.ready || session.stopReason) return;
    session.ready = true;
    session.announcement.abort();
    void watchConnection(session);
  }

  function refuseAdmission(
    session: Session | undefined,
    activity: string,
  ): WorkerRefusal | undefined {
    if (session) observeWorker(session);
    if (session?.stopReason)
      return { outcome: 'unavailable', reason: 'worker_draining' };
    if (!session || permission(session) !== 'enabled')
      return { outcome: 'revoked', reason: 'local_permission_disabled' };
    if (!session.functions.has(activity))
      return { outcome: 'unavailable', reason: 'activity_not_accepted' };
    if (session.inFlight >= session.registration!.concurrency)
      return { outcome: 'capacity-limited', reason: 'no_capacity' };
    return undefined;
  }

  const interceptor =
    (session: Session): ActivityInterceptorsFactory =>
    (context) => ({
      inbound: {
        async execute(input, next) {
          // A delivered task proves a poll was outstanding and answered.
          markReady(session);
          setConnected(session, true);
          const { info } = context;
          const execution = info.workflowExecution;
          const runId = execution?.runId ?? info.activityRunId;
          if (session !== current || !runId)
            throw refusalFailure({
              outcome: 'unavailable',
              reason: 'unsafe_request',
            });
          const request: WorkerActivityRequest = {
            operationId: `activity-${createHash('sha256')
              .update(
                JSON.stringify([
                  info.namespace,
                  execution?.workflowId ?? null,
                  runId,
                  info.activityId,
                ]),
              )
              .digest('hex')}`,
            principal,
            scope,
            installationId,
            expectedGeneration: session.identity?.generation ?? 0,
            activity: info.activityType,
            requiredCapabilities: [],
          };
          const controller = new AbortController();
          const signal = AbortSignal.any([
            context.cancellationSignal,
            controller.signal,
          ]);
          const admission = await adapter.admit(request, {
            signal,
            currentAuthority: () =>
              recheckRunningWorkerCandidate(
                request,
                session.identity!,
                snapshotFor(session, 'running'),
              ),
          });
          if (!admission.admitted) throw refusalFailure(admission);
          const attempt = {
            engineActivityId: info.activityId,
            attemptNumber: info.attempt,
          };
          let result: unknown;
          polled.set(attempt, {
            session,
            execution: {
              namespace: info.namespace,
              ...(execution && { workflowId: execution.workflowId }),
              runId,
              activityName: info.activityType,
              attemptNumber: info.attempt,
            },
            controller,
            temporalSignal: context.cancellationSignal,
            async run() {
              result = await next(input);
            },
          });
          // Either read before the start can fail, and then nothing has run.
          let unreadable = false;
          const refusedUnread = () =>
            refusalFailure({ reason: 'authority_unreadable' });
          let dispatched: Awaited<ReturnType<typeof dispatchWorkerActivity>>;
          try {
            dispatched = await dispatchWorkerActivity({
              adapter,
              request,
              attempt,
              selected: session.identity!,
              readSnapshot: () =>
                snapshotFor(session, 'admission', () => {
                  unreadable = true;
                }),
              signal,
            });
          } catch (error) {
            throw unreadable ? refusedUnread() : error;
          }
          if (!dispatched.dispatched) {
            const reason = stopCause(session);
            if (reason) requestStop(session, reason);
            throw unreadable ? refusedUnread() : refusalFailure(dispatched);
          }
          return result;
        },
      },
    });

  async function launch(session: Session): Promise<void> {
    const { signal } = session.stop;
    let running: Promise<void> | undefined;
    try {
      const { request, functions } = await abortable(describeWorker, signal);
      session.acceptedAt = runtime.now();
      let response: unknown;
      try {
        response = await abortable(
          () => enrollment.register(request, { signal }),
          signal,
        );
      } catch {
        throw new TemporalWorkerError(
          'registration_failed',
          'The registration call failed',
        );
      }
      const registration = checkRegistration(response, request);
      session.registration = registration;
      session.acceptedAt = session.readAt = runtime.now();
      session.identity = {
        workerId,
        registrationId: registration.registrationId,
        generation: registration.generation,
      };
      for (const name of registration.acceptedActivities)
        session.functions.set(name, functions.get(name)!);
      // A refused Worker never polls.
      const refused = authorityLoss(session);
      if (refused) requestStop(session, refused);
      if (signal.aborted) throw halted(session);
      // Liveness starts here, so a slow start stays inside the freshness window.
      void reportLiveness(session);
      void watchAuthority(session);
      try {
        session.worker = await runtime.createWorker({
          connection: options.connection,
          namespace: options.namespace,
          taskQueue: options.taskQueue,
          identity: workerId,
          activities: Object.fromEntries(session.functions),
          maxConcurrentActivityTaskExecutions: registration.concurrency,
          shutdownGraceTime: options.shutdownGraceTime,
          interceptors: { activity: [interceptor(session)] },
        });
      } catch (error) {
        throw new TemporalWorkerError(
          'worker_failed',
          'The Temporal Worker could not be created',
          { cause: error },
        );
      }
      // A created Worker must run, even when stopped, to release the connection.
      running = session.worker.run().then(
        () => finish(session, 'worker_stopped'),
        () => {
          for (const controllers of session.attempts.values())
            for (const controller of controllers) controller.abort();
          finish(session, 'worker_failed');
        },
      );
      const shutDown = () => void shutDownWhenRunning(session);
      if (signal.aborted) shutDown();
      else signal.addEventListener('abort', shutDown, { once: true });
      while (!session.ready && !signal.aborted) {
        if (session.worker.getStatus().hasOutstandingActivityPoll)
          markReady(session);
        else await pause(runtime.pollMilliseconds, signal);
      }
      if (session.ready) return;
      throw halted(session);
    } catch (error) {
      const stopped = signal.aborted;
      if (running) await running;
      else
        finish(
          session,
          error instanceof TemporalWorkerError && error.code === 'worker_failed'
            ? 'worker_failed'
            : 'start_failed',
        );
      throw stopped && session.stopReason ? halted(session) : error;
    }
  }

  function startWorker(): Promise<void> {
    const session = current;
    if (session) observeWorker(session);
    if (session && !session.finished.signal.aborted) {
      if (!session.stopReason) return session.started!;
      const requested = stops;
      return session.done.promise.then(() => {
        if (stops !== requested)
          throw new TemporalWorkerError('stopped', 'The Worker was stopped');
        return startWorker();
      });
    }
    const next: Session = {
      stop: new AbortController(),
      finished: new AbortController(),
      done: Promise.withResolvers(),
      ready: false,
      connected: true,
      announcement: new AbortController(),
      functions: new Map(),
      inFlight: 0,
      sequence: 0,
      acceptedAt: 0,
      readAt: 0,
      disowned: false,
      attempts: new Map(),
    };
    current = next;
    next.started = launch(next);
    return next.started;
  }

  function stopWorker(): Promise<void> {
    stops++;
    if (!current) return Promise.resolve();
    requestStop(current, 'requested');
    return current.done.promise;
  }

  function statusOf(session: Session | undefined): TemporalWorkerStatus {
    if (!session) return { state: 'stopped', inFlight: 0 };
    observeWorker(session);
    return {
      state: session.finished.signal.aborted
        ? 'stopped'
        : session.stopReason
          ? 'draining'
          : !session.ready
            ? 'starting'
            : session.connected
              ? 'ready'
              : 'disconnected',
      inFlight: session.inFlight,
      ...(session.stopReason && { stopReason: session.stopReason }),
      ...(session.identity && { registration: session.identity }),
    };
  }

  const abortAttempts = () => {
    for (const controllers of current?.attempts.values() ?? [])
      for (const controller of controllers) controller.abort();
  };

  const adapter: TemporalWorkerAdapter = {
    startWorker,
    stopWorker,
    status: () => statusOf(current),
    localPermission: () => permission(current),
    async untilStopped() {
      // A queued restart can replace the current session before this resumes.
      const session = current;
      await session?.done.promise;
      return statusOf(session);
    },
    async advertise() {
      return (await describeWorker()).request;
    },
    async admit(request): Promise<WorkerAdmission> {
      const refusal = refuseAdmission(current, request.activity);
      return refusal ? { admitted: false, ...refusal } : { admitted: true };
    },
    async start(request, attempt, context) {
      const task = polled.get(attempt);
      polled.delete(attempt);
      if (!task || task.session !== current)
        throw new TemporalWorkerError(
          'not_polled',
          'This adapter runs only an Activity task its Worker polled',
        );
      const authority = context.currentAuthority();
      if (!authority.ok) throw refusalFailure(authority);
      const { session, controller } = task;
      const { operationId } = request;
      const selected = session.identity!;
      const controllers = session.attempts.get(operationId) ?? new Set();
      session.attempts.set(operationId, controllers.add(controller));
      session.inFlight++;
      const running: TemporalWorkerAttempt = Object.freeze({
        ...task.execution,
        operationId,
        signal: context.signal,
        currentAuthority: () =>
          recheckRunningWorkerCandidate(
            request,
            selected,
            snapshotFor(session, 'running'),
          ),
      });
      let settled = false;
      attemptAuthorities.set(running, {
        principal,
        scope,
        installationId,
        running: () => !settled,
        check({ connection, billingIntent }) {
          let unreadable = false;
          const authority = recheckRunningWorkerCandidate(
            {
              ...request,
              connection,
              ...(billingIntent !== undefined && { billingIntent }),
            },
            selected,
            snapshotFor(session, 'running', () => {
              unreadable = true;
            }),
          );
          return unreadable
            ? { ok: false, reason: 'authority_unreadable' }
            : authority;
        },
      });
      try {
        await attemptStorage.run(running, () => task.run());
      } catch (error) {
        // Only the abort itself is relabelled. A failure the Activity chose
        // keeps its type, so its retry policy still applies.
        if (
          controller.signal.aborted &&
          !task.temporalSignal.aborted &&
          isAbort(error)
        )
          throw ApplicationFailure.create({
            message: 'The Worker cancelled this attempt',
            type: 'WorkerAttemptCancelled',
            nonRetryable: false,
            cause: error as Error,
          });
        throw error;
      } finally {
        settled = true;
        session.inFlight--;
        controllers.delete(controller);
        if (!controllers.size) session.attempts.delete(operationId);
      }
    },
    async heartbeat(registrationId, generation) {
      if (
        current?.identity?.registrationId !== registrationId ||
        current.identity.generation !== generation
      )
        throw new TemporalWorkerError(
          'unknown_registration',
          'The heartbeat names a registration this Worker does not hold',
        );
      return nextHeartbeat(current);
    },
    async cancel(operationId) {
      for (const controller of current?.attempts.get(operationId) ?? [])
        controller.abort();
    },
    async drain(context: WorkerAdapterContext) {
      const stopped = stopWorker();
      try {
        await abortable(() => stopped, context.signal);
      } catch (error) {
        abortAttempts();
        throw error;
      }
    },
  };
  return adapter;
}

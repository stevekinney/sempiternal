import {
  applyWorkerHeartbeat,
  applyWorkerPairing,
  authorizeWorkerPairing,
  dispatchWorkerActivity,
  observeWorkerPairing,
  parseWorkerRegistrationRequest,
  parseWorkerSessionRecord,
  planWorkerRegistration,
  recheckRunningWorkerCandidate,
  selectWorkerCandidate,
  supersedeWorkerSession,
  type WorkerActivityAttempt,
  type WorkerActivityRequest,
  type WorkerEligibilitySnapshot,
  type WorkerPairingStore,
  type WorkerSessionRecord,
} from '@lostgradient/backchannel/worker-contracts';
import type {
  WorkerConformanceCaller,
  WorkerConformanceEnvironment,
  WorkerConformanceSubject,
} from '@lostgradient/backchannel/worker-testing';

/** The receiver's checks that a fault control can switch off, one at a time. */
export type ConformanceReceiverFaults = Readonly<{
  registrationOwnership?: boolean;
  dispatchPrincipal?: boolean;
}>;

/**
 * The receiver the conformance kit drives: pairing, registration, heartbeats,
 * selection and dispatch, in memory and on the kit's clock. It does not run an
 * Activity itself. Each dispatch it accepts goes to `run`.
 */
export function createConformanceReceiver(
  environment: WorkerConformanceEnvironment,
  {
    run,
    revoked,
    faults = {},
  }: {
    /** Run one accepted dispatch on the engine, and settle when it has. */
    run(
      request: WorkerActivityRequest,
      attempt: WorkerActivityAttempt,
    ): Promise<void>;
    /** An owner revoked this installation's binding. */
    revoked(installationId: string): void;
    faults?: ConformanceReceiverFaults;
  },
): WorkerConformanceSubject {
  const pairings = new Map<
    string,
    NonNullable<Awaited<ReturnType<WorkerPairingStore['load']>>>
  >();
  const sessions: WorkerSessionRecord[] = [];
  const generations = new Map<string, number>();
  const errors: unknown[] = [];
  const traces: unknown[] = [];

  const installationOf = (installationId: string) =>
    environment.installations.find(
      (installation) => installation.installationId === installationId,
    );

  const store: WorkerPairingStore = {
    async load({ installationId }) {
      return pairings.get(installationId);
    },
    async commit({ installationId }, expectedRevision, record) {
      await environment.beforePairingCommit();
      if (pairings.get(installationId)?.revision !== expectedRevision)
        return false;
      const revision = String(Number(expectedRevision ?? 0) + 1);
      pairings.set(installationId, { revision, record });
      return true;
    },
  };

  /** Whether the caller's machine holds the live pairing of an installation. */
  function owns(caller: WorkerConformanceCaller, installationId: string) {
    const record = pairings.get(installationId)?.record;
    return (
      !!record &&
      authorizeWorkerPairing(record, caller.authority, record.generation)
    );
  }

  const report = <Refusal>(refusal: Refusal) => {
    errors.push(refusal);
    return refusal;
  };

  function snapshot(request: WorkerActivityRequest): WorkerEligibilitySnapshot {
    const installation = installationOf(request.installationId);
    const pairing = pairings.get(request.installationId)?.record;
    return {
      now: environment.now(),
      connections: [],
      grant: {
        // The dispatch principal check: work is granted to the owner alone.
        principal: faults.dispatchPrincipal
          ? request.principal
          : (installation?.ownerId ?? ''),
        scope: installation?.scopeId ?? '',
        revoked: pairing?.state !== 'active',
        activities: ['sendEmail'],
        capabilities: [],
        connections: [],
        billingIntents: [],
      },
      candidates: sessions
        .filter((record) => record.installationId === request.installationId)
        .map((record) => ({
          record,
          localPermission: 'enabled' as const,
          inFlight: 0,
        })),
    };
  }

  return {
    async pair(command, caller) {
      const result = await applyWorkerPairing(
        store,
        command,
        caller.authority,
        environment.now(),
      );
      if (!result.ok) return report(result);
      if (result.status.state === 'revoked')
        revoked(result.status.installationId);
      return result;
    },
    async observePairing(caller) {
      const record = pairings.get(caller.authority.installationId)?.record;
      return record && observeWorkerPairing(record, caller.authority);
    },
    async register(input, caller) {
      const rejected = (
        code: 'invalid_registration' | 'binding_not_permitted',
      ) =>
        report({
          version: 1,
          kind: 'worker-registration-response',
          outcome: 'rejected',
          code,
        } as const);
      const parsed = parseWorkerRegistrationRequest(input);
      if (!parsed.ok) return rejected('invalid_registration');
      const request = parsed.value;
      const installation = installationOf(request.installationId);
      // The registration ownership check.
      if (
        !installation ||
        request.bindingId !== installation.bindingId ||
        (!faults.registrationOwnership && !owns(caller, request.installationId))
      )
        return rejected('binding_not_permitted');

      const {
        version: _version,
        kind: _kind,
        installationId,
        bindingId,
        workerId,
        resumeGeneration: _resumeGeneration,
        ...claims
      } = request;
      const index = sessions.findLastIndex(
        (record) => record.installationId === installationId,
      );
      const current = sessions[index];
      const highWaterGeneration = generations.get(installationId) ?? 0;
      const plan = planWorkerRegistration({
        request,
        ...(current && { current }),
        highWaterGeneration,
      });
      generations.set(installationId, plan.generation);
      const now = environment.now();
      let record: WorkerSessionRecord;
      if (plan.resumed) {
        record = sessions[index] = { ...current!, lastSeenAt: now };
      } else {
        const created = parseWorkerSessionRecord({
          version: 1,
          kind: 'worker-session-record',
          scope: installation.scopeId,
          installationId,
          bindingId,
          // Short, because the contract refuses an identifier shaped like a secret.
          registrationId: `registration-${environment.installations.indexOf(installation)}-${plan.generation}`,
          workerId,
          generation: plan.generation,
          lifecycle: 'active',
          registeredAt: now,
          lastSeenAt: now,
          lastSequence: 0,
          heartbeat: environment.heartbeatPolicy,
          grants: [],
          accepted: {
            activities: claims.activities.filter(
              (name) => name === 'sendEmail',
            ),
            concurrency: claims.concurrency,
            verifiedConnections: [],
          },
          claims,
        });
        if (!created.ok) return rejected('invalid_registration');
        if (current) sessions[index] = supersedeWorkerSession(current);
        record = created.value;
        sessions.push(record);
      }
      return {
        version: 1,
        kind: 'worker-registration-response',
        outcome: 'accepted',
        registrationId: record.registrationId,
        scope: record.scope,
        generation: record.generation,
        ...(plan.supersedesGeneration && {
          supersedesGeneration: plan.supersedesGeneration,
        }),
        acceptedActivities: record.accepted.activities,
        concurrency: record.accepted.concurrency,
        verifiedConnections: [],
        capabilityGrants: [],
        heartbeat: record.heartbeat,
        registeredAt: record.registeredAt,
      };
    },
    async heartbeat(heartbeat, caller) {
      const index = sessions.findIndex(
        (record) => record.registrationId === heartbeat.registrationId,
      );
      const current = sessions[index];
      const applied =
        current && owns(caller, current.installationId)
          ? applyWorkerHeartbeat(current, heartbeat, environment.now())
          : ({ ok: false, code: 'wrong_registration' } as const);
      if (!applied.ok)
        return report({
          version: 1,
          kind: 'worker-heartbeat-response',
          outcome: 'rejected',
          code: applied.code,
        } as const);
      sessions[index] = applied.record;
      return {
        version: 1,
        kind: 'worker-heartbeat-response',
        outcome: 'accepted',
        sequence: heartbeat.sequence,
        lastSeenAt: applied.record.lastSeenAt,
      };
    },
    // A dropped connection changes nothing here: freshness decides.
    async disconnect() {},
    async dispatch(request, attempt) {
      traces.push({ operationId: request.operationId });
      const selection = selectWorkerCandidate(request, snapshot(request));
      if (!selection.ok)
        return report({
          dispatched: false,
          outcome: selection.outcome,
          reason: selection.reason,
        } as const);
      const { selected } = selection;
      const { signal } = new AbortController();
      const engine = environment.adapterFor(request.installationId);
      const admission = await engine.admit(request, {
        signal,
        currentAuthority: () =>
          recheckRunningWorkerCandidate(request, selected, snapshot(request)),
      });
      if (!admission.admitted)
        return report({
          dispatched: false,
          outcome: admission.outcome,
          reason: admission.reason,
        } as const);
      try {
        const result = await dispatchWorkerActivity({
          adapter: {
            ...engine,
            start: (accepted, started) => run(accepted, started),
          },
          request,
          attempt,
          selected,
          readSnapshot: () => snapshot(request),
          signal,
        });
        return result.dispatched ? result : report(result);
      } catch (error) {
        errors.push({ message: 'A dispatched Activity failed' });
        throw error;
      }
    },
    async publicRecord() {
      return {
        summaries: {
          installations: [...pairings].map(([installationId, { record }]) => ({
            installationId,
            state: record.state,
          })),
          workers: sessions.map(
            ({ installationId, workerId, generation, lifecycle }) => ({
              installationId,
              workerId,
              generation,
              lifecycle,
            }),
          ),
        },
        errors,
        traces,
      };
    },
    async dispose() {},
  };
}

import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  applyWorkerHeartbeat,
  parseWorkerSessionRecord,
  planWorkerRegistration,
  supersedeWorkerSession,
  type WorkerConnectionState,
  type WorkerEligibilitySnapshot,
  type WorkerHeartbeat,
  type WorkerSessionRecord,
} from '@lostgradient/backchannel/worker-contracts';
import type { ActivityInterceptorsFactory } from '@temporalio/worker';
import {
  createCustomerWorkerAdapter,
  type CustomerWorkerRuntime,
  type TemporalWorkerAdapter,
  type TemporalWorkerAdapterOptions,
  type TemporalWorkerCapabilities,
} from '../../src/server/customer-worker.js';

export async function until(description: string, accepted: () => boolean) {
  for (let turn = 0; turn < 2_000; turn++) {
    if (accepted()) return;
    await delay(1);
  }
  assert.fail(`Never observed ${description}`);
}

export function fakeWorkers() {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    polling = false;
    runState = 'INITIALIZED';
    inFlight = 0;
    failure: Error | undefined;
    /** Set by a plugin that awaits before it lets the SDK Worker run. */
    deferred: Promise<void> | undefined;
    readonly options: Parameters<CustomerWorkerRuntime['createWorker']>[0];
    constructor(options: FakeWorker['options']) {
      this.options = options;
    }
    async run() {
      if (this.deferred) await this.deferred;
      this.runState = 'RUNNING';
      while (this.runState === 'RUNNING' || this.inFlight) {
        if (this.failure) {
          this.runState = 'FAILED';
          throw this.failure;
        }
        await delay(1);
      }
      this.runState = 'STOPPED';
    }
    shutdown() {
      assert.equal(this.runState, 'RUNNING');
      this.runState = 'DRAINING';
    }
    getStatus() {
      return {
        runState: this.runState,
        hasOutstandingActivityPoll: this.polling,
      };
    }
    /** Deliver one polled task through the installed Activity interceptor. */
    async deliver(
      activityType: string,
      input: {
        args?: unknown[];
        activityId?: string;
        attempt?: number;
        cancellationSignal?: AbortSignal;
        standalone?: { activityRunId?: string };
      } = {},
    ) {
      const activities = this.options.activities as Record<
        string,
        (...arguments_: unknown[]) => Promise<unknown>
      >;
      const factory = this.options.interceptors!
        .activity![0] as ActivityInterceptorsFactory;
      const context = {
        info: {
          activityType,
          activityId: input.activityId ?? '1',
          attempt: input.attempt ?? 1,
          namespace: 'default',
          ...(input.standalone ?? {
            workflowExecution: { workflowId: 'order', runId: 'run-1' },
          }),
        },
        cancellationSignal:
          input.cancellationSignal ?? new AbortController().signal,
      };
      const interceptors = factory(context as never);
      this.inFlight++;
      try {
        return await interceptors.inbound!.execute!(
          { args: input.args ?? [], headers: {} },
          async ({ args }) => activities[activityType]!(...args),
        );
      } finally {
        this.inFlight--;
      }
    }
  }
  return {
    workers,
    createWorker: async (options: FakeWorker['options']) => {
      const worker = new FakeWorker(options);
      workers.push(worker);
      return worker;
    },
  };
}

export function enrollment(clock: { now: number }) {
  const records: WorkerSessionRecord[] = [];
  const heartbeats: WorkerHeartbeat[] = [];
  const state = {
    records,
    heartbeats,
    registrations: 0,
    revoked: false,
    lifecycle: undefined as WorkerSessionRecord['lifecycle'] | undefined,
    localPermission: () => 'disabled' as 'enabled' | 'disabled',
    hangHeartbeats: false,
    rejectHeartbeats: false,
    engineReachable: true,
    hangEngineProbe: false,
    intervalMilliseconds: 1_000,
    /** What the receiver grants beyond the Activity names. */
    activities: ['charge', 'hold', 'unaccepted'],
    connections: [] as WorkerConnectionState[],
    billingIntents: [] as string[],
    /** Granted connections, when not the ones the receiver has a state for. */
    grantedConnections: undefined as
      WorkerConnectionState['reference'][] | undefined,
    /** Make the next snapshot reads throw. */
    unreadable: false,
  };
  // Tests replace individual calls to model a misbehaving receiver.
  const api: {
    -readonly [
      Name in keyof TemporalWorkerAdapterOptions['enrollment']
    ]: TemporalWorkerAdapterOptions['enrollment'][Name];
  } = {
    async register(request) {
      state.registrations++;
      const current = records.at(-1);
      const plan = planWorkerRegistration({
        request,
        ...(current && { current }),
        highWaterGeneration: current?.generation ?? 0,
      });
      if (current)
        records[records.length - 1] = supersedeWorkerSession(current);
      const registrationId = `registration-${plan.generation}`;
      const {
        version: _version,
        kind: _kind,
        installationId,
        bindingId,
        workerId,
        ...claims
      } = request;
      const parsed = parseWorkerSessionRecord({
        version: 1,
        kind: 'worker-session-record',
        scope: 'scope-1',
        installationId,
        bindingId,
        registrationId,
        workerId,
        generation: plan.generation,
        lifecycle: 'active',
        registeredAt: clock.now,
        lastSeenAt: clock.now,
        lastSequence: 0,
        heartbeat: {
          intervalMilliseconds: state.intervalMilliseconds,
          freshnessMilliseconds: 3_000,
        },
        grants: [],
        accepted: {
          activities: claims.activities,
          concurrency: claims.concurrency,
          verifiedConnections: claims.connections.map(
            ({ reference }) => reference,
          ),
        },
        claims,
      });
      assert.ok(parsed.ok);
      records.push(parsed.value);
      return {
        version: 1,
        kind: 'worker-registration-response',
        outcome: 'accepted',
        registrationId,
        scope: 'scope-1',
        generation: plan.generation,
        acceptedActivities: claims.activities,
        concurrency: claims.concurrency,
        verifiedConnections: parsed.value.accepted.verifiedConnections,
        capabilityGrants: [],
        heartbeat: parsed.value.heartbeat,
        registeredAt: clock.now,
      };
    },
    async heartbeat(heartbeat) {
      heartbeats.push(heartbeat);
      if (state.hangHeartbeats) return new Promise(() => {});
      const applied = applyWorkerHeartbeat(
        records.at(-1)!,
        heartbeat,
        clock.now,
      );
      if (!applied.ok || state.rejectHeartbeats)
        return {
          version: 1,
          kind: 'worker-heartbeat-response',
          outcome: 'rejected',
          code: applied.ok ? 'not_active' : applied.code,
        };
      records[records.length - 1] = applied.record;
      return {
        version: 1,
        kind: 'worker-heartbeat-response',
        outcome: 'accepted',
        sequence: heartbeat.sequence,
        lastSeenAt: applied.record.lastSeenAt,
      };
    },
    readSnapshot: (): WorkerEligibilitySnapshot => {
      if (state.unreadable) throw new Error('unreadable snapshot');
      return {
        now: clock.now,
        connections: state.connections,
        grant: {
          principal: 'owner',
          scope: 'scope-1',
          revoked: state.revoked,
          activities: state.activities,
          capabilities: [],
          connections:
            state.grantedConnections ??
            state.connections.map(({ reference }) => reference),
          billingIntents: state.billingIntents,
        },
        candidates: records.map((record) => ({
          record: state.lifecycle
            ? { ...record, lifecycle: state.lifecycle }
            : record,
          localPermission: state.localPermission(),
          inFlight: 0,
        })),
      };
    },
  };
  return { state, api };
}

export function harness(
  context: TestContext,
  overrides: Partial<TemporalWorkerAdapterOptions> = {},
  capabilities: () => TemporalWorkerCapabilities = () => ({
    activities: { charge: async (amount: unknown) => amount },
    capabilities: ['cancellation', 'graceful-drain'],
  }),
) {
  const clock = { now: 1_700_000_000_000 };
  const workers = fakeWorkers();
  const control = enrollment(clock);
  const options: TemporalWorkerAdapterOptions = {
    connection: {} as TemporalWorkerAdapterOptions['connection'],
    namespace: 'default',
    taskQueue: 'payments',
    principal: 'owner',
    scope: 'scope-1',
    installationId: 'installation-1',
    bindingId: 'binding-1',
    workerId: 'worker-1',
    deployment: { name: 'payments', buildId: 'build-1' },
    concurrency: 2,
    shutdownGraceTime: '10s',
    enrollment: control.api,
    resolveCapabilities: capabilities,
    ...overrides,
  };
  const adapter: TemporalWorkerAdapter = createCustomerWorkerAdapter(options, {
    createWorker: workers.createWorker,
    now: () => clock.now,
    sdkVersion: '1.26.0',
    pollMilliseconds: 1,
    engineReachable: () =>
      control.state.hangEngineProbe
        ? new Promise<boolean>(() => {})
        : Promise.resolve(control.state.engineReachable),
    engineProbeMilliseconds: 1,
  });
  control.state.localPermission = () => adapter.localPermission();
  context.after(async () => {
    for (const worker of workers.workers) worker.failure = undefined;
    await adapter.stopWorker();
  });
  return { adapter, options, clock, workers: workers.workers, ...control };
}

export async function ready(value: ReturnType<typeof harness>) {
  const started = value.adapter.startWorker();
  await until('a Worker', () => value.workers.at(-1)?.runState === 'RUNNING');
  value.workers.at(-1)!.polling = true;
  await started;
  return value.workers.at(-1)!;
}

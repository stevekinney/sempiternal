import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  applyWorkerHeartbeat,
  parseWorkerSessionRecord,
  planWorkerRegistration,
  selectWorkerCandidate,
  supersedeWorkerSession,
  type WorkerActivityRequest,
  type WorkerEligibilitySnapshot,
  type WorkerHeartbeat,
  type WorkerSessionRecord,
} from '@lostgradient/backchannel/worker-contracts';
import { ApplicationFailure } from '@temporalio/common';
import type { ActivityInterceptorsFactory } from '@temporalio/worker';
import {
  createCustomerWorkerAdapter,
  currentWorkerAttempt,
  TemporalWorkerError,
  type CustomerWorkerRuntime,
  type TemporalWorkerAdapter,
  type TemporalWorkerAdapterOptions,
  type TemporalWorkerCapabilities,
} from '../src/server/customer-worker.js';

async function until(description: string, accepted: () => boolean) {
  for (let turn = 0; turn < 2_000; turn++) {
    if (accepted()) return;
    await delay(1);
  }
  assert.fail(`Never observed ${description}`);
}

function fakeWorkers() {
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

function enrollment(clock: { now: number }) {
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
          verifiedConnections: [],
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
        verifiedConnections: [],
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
    readSnapshot: (): WorkerEligibilitySnapshot => ({
      now: clock.now,
      connections: [],
      grant: {
        principal: 'owner',
        scope: 'scope-1',
        revoked: state.revoked,
        activities: ['charge', 'hold', 'unaccepted'],
        capabilities: [],
        connections: [],
        billingIntents: [],
      },
      candidates: records.map((record) => ({
        record: state.lifecycle
          ? { ...record, lifecycle: state.lifecycle }
          : record,
        localPermission: state.localPermission(),
        inFlight: 0,
      })),
    }),
  };
  return { state, api };
}

function harness(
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

async function ready(value: ReturnType<typeof harness>) {
  const started = value.adapter.startWorker();
  await until('a Worker', () => value.workers.at(-1)?.runState === 'RUNNING');
  value.workers.at(-1)!.polling = true;
  await started;
  return value.workers.at(-1)!;
}

function request(
  value: ReturnType<typeof harness>,
  activity = 'charge',
): WorkerActivityRequest {
  const record = value.state.records.at(-1)!;
  return {
    operationId: 'operation',
    principal: 'owner',
    scope: 'scope-1',
    installationId: 'installation-1',
    expectedGeneration: record.generation,
    activity,
    requiredCapabilities: [],
  };
}

const refused = (reason: string) => (error: unknown) => {
  const failure = error as { type?: string; nonRetryable?: boolean };
  assert.equal(failure.type, 'WorkerAdmissionRefused');
  assert.equal(failure.nonRetryable, false);
  assert.match((error as Error).message, new RegExp(reason));
  return true;
};

const failedWith = (code: string) => (error: unknown) =>
  error instanceof TemporalWorkerError && error.code === code;

test('a Worker becomes eligible only after its Activity poll is outstanding', async (context) => {
  const value = harness(context);
  const started = value.adapter.startWorker();
  await until('a Worker', () => value.workers[0]?.runState === 'RUNNING');
  assert.equal(value.adapter.status().state, 'starting');
  assert.equal(value.adapter.localPermission(), 'disabled');
  const before = selectWorkerCandidate(
    request(value),
    value.api.readSnapshot(),
  );
  assert.equal(!before.ok && before.reason, 'local_permission_disabled');
  // Liveness is reported from registration, as a Worker taking no work yet.
  await until('a heartbeat', () => value.state.heartbeats.length === 1);
  assert.equal(value.state.heartbeats[0]!.state, 'busy');
  value.workers[0]!.polling = true;
  await started;
  assert.equal(value.adapter.status().state, 'ready');
  assert.equal(
    selectWorkerCandidate(request(value), value.api.readSnapshot()).ok,
    true,
  );
  await until('a second heartbeat', () => value.state.heartbeats.length === 2);
  assert.deepEqual(value.state.heartbeats[1], {
    version: 1,
    kind: 'worker-heartbeat',
    registrationId: 'registration-1',
    generation: 1,
    sequence: 2,
    state: 'ready',
    inFlight: 0,
  });
  assert.equal(value.workers[0]!.options.identity, 'worker-1');
  assert.equal(value.workers[0]!.options.shutdownGraceTime, '10s');
  assert.equal(
    value.workers[0]!.options.maxConcurrentActivityTaskExecutions,
    2,
  );
  assert.equal(await value.workers[0]!.deliver('charge', { args: [7] }), 7);
});

test('duplicate start and stop calls keep one active Worker', async (context) => {
  const value = harness(context);
  const first = value.adapter.startWorker();
  const second = value.adapter.startWorker();
  await until('a Worker', () => value.workers[0]?.runState === 'RUNNING');
  value.workers[0]!.polling = true;
  await Promise.all([first, second]);
  await value.adapter.startWorker();
  assert.equal(value.state.registrations, 1);
  assert.equal(value.workers.length, 1);
  await Promise.all([value.adapter.stopWorker(), value.adapter.stopWorker()]);
  await value.adapter.stopWorker();
  assert.equal(value.workers[0]!.runState, 'STOPPED');
  assert.equal(value.adapter.status().state, 'stopped');
  assert.equal(value.adapter.status().stopReason, 'requested');
  await ready(value);
  assert.equal(value.workers.length, 2);
  assert.equal(value.state.registrations, 2);
  assert.equal(value.adapter.status().registration?.generation, 2);
});

test('stopping during registration or before readiness leaves no poller', async (context) => {
  const held = harness(context);
  const register = held.api.register;
  held.api.register = () => new Promise(() => {});
  const started = assert.rejects(
    held.adapter.startWorker(),
    failedWith('stopped'),
  );
  await held.adapter.stopWorker();
  await started;
  assert.equal(held.workers.length, 0);
  held.api.register = register;

  const unready = assert.rejects(
    held.adapter.startWorker(),
    failedWith('stopped'),
  );
  await until('a Worker', () => held.workers[0]?.runState === 'RUNNING');
  await held.adapter.stopWorker();
  await unready;
  assert.equal(held.workers[0]!.runState, 'STOPPED');
});

test('a stop cancels a start that is waiting for a drain', async (context) => {
  const value = harness(context);
  await ready(value);
  const stopping = value.adapter.stopWorker();
  const restart = assert.rejects(
    value.adapter.startWorker(),
    failedWith('stopped'),
  );
  await value.adapter.stopWorker();
  await Promise.all([stopping, restart]);
  assert.equal(value.workers.length, 1);
});

test('registration fails closed before any poll', async (context) => {
  type Register = TemporalWorkerAdapterOptions['enrollment']['register'];
  const cases: [string, string, (value: ReturnType<typeof harness>) => void][] =
    [
      [
        'rejected',
        'registration_rejected',
        (value) => {
          value.api.register = async () => ({
            version: 1,
            kind: 'worker-registration-response',
            outcome: 'rejected',
            code: 'binding_not_permitted',
          });
        },
      ],
      ...(
        [
          ['unsupported version', { version: 2 }],
          ['foreign scope', { scope: 'scope-2' }],
          ['unclaimed Activity', { acceptedActivities: ['charge', 'other'] }],
          ['no accepted Activity', { acceptedActivities: [] }],
          ['widened concurrency', { concurrency: 3 }],
          [
            'unclaimed connection',
            { verifiedConnections: [{ scope: 'scope-1', id: 'model-1' }] },
          ],
        ] as const
      ).map(
        ([name, change]): [
          string,
          string,
          (value: ReturnType<typeof harness>) => void,
        ] => [
          name,
          'invalid_registration_response',
          (value) => {
            const register = value.api.register;
            value.api.register = async (...arguments_: Parameters<Register>) =>
              ({
                ...(await register(...arguments_)),
                ...change,
              }) as Awaited<ReturnType<Register>>;
          },
        ],
      ),
      [
        'revoked identity',
        'authority_lost',
        (value) => {
          value.state.revoked = true;
        },
      ],
      [
        'expired session',
        'authority_lost',
        (value) => {
          const register = value.api.register;
          value.api.register = async (...arguments_: Parameters<Register>) => {
            const response = await register(...arguments_);
            value.clock.now += 3_001;
            return response;
          };
        },
      ],
      [
        'unreachable enrollment',
        'registration_failed',
        (value) => {
          value.api.register = async () => {
            throw new Error('token=enrollment-secret');
          };
        },
      ],
      [
        'unreadable snapshot',
        'authority_lost',
        (value) => {
          value.api.readSnapshot = () => {
            throw new Error('token=enrollment-secret');
          };
        },
      ],
    ];
  for (const [name, code, arrange] of cases)
    await context.test(name, async (inner) => {
      const value = harness(inner);
      arrange(value);
      await assert.rejects(value.adapter.startWorker(), (error) => {
        assert.ok(error instanceof TemporalWorkerError);
        assert.equal(error.code, code);
        assert.doesNotMatch(
          `${error.message} ${String(error.cause)}`,
          /secret/,
        );
        return true;
      });
      assert.equal(value.workers.length, 0);
      assert.equal(value.adapter.status().state, 'stopped');
      assert.equal(value.adapter.localPermission(), 'disabled');
    });
});

test('unsafe capabilities are refused before registration', async (context) => {
  const implementation = async () => 1;
  const connection = (label: string, extra: object = {}) => ({
    activities: { charge: implementation },
    connections: [
      {
        kind: 'model' as const,
        reference: { scope: 'scope-1', id: 'model-1' },
        summary: { label, availability: 'available' as const },
        ...extra,
      },
    ],
  });
  const cases: [string, unknown][] = [
    ['default Activity', { activities: { default: implementation } }],
    ['no Activities', { activities: {} }],
    ['non-function', { activities: { charge: 'remote' } }],
    ['secret-shaped summary', connection('sk-live-enrollment-secret')],
    ['machine path', connection('/srv/worker/keys')],
    ['extra connection field', connection('Primary', { apiKey: 'value' })],
  ];
  for (const [name, resolved] of cases)
    await context.test(name, async (inner) => {
      const value = harness(
        inner,
        {},
        () => resolved as TemporalWorkerCapabilities,
      );
      await assert.rejects(value.adapter.startWorker(), (error) => {
        assert.ok(error instanceof TemporalWorkerError);
        assert.equal(error.code, 'invalid_capabilities');
        assert.doesNotMatch(error.message, /enrollment-secret|\/srv/);
        return true;
      });
      assert.equal(value.state.registrations, 0);
      assert.equal(value.workers.length, 0);
    });
});

test('the advertised summary holds only public descriptors', async (context) => {
  const value = harness(context, {}, () => ({
    activities: { hold: async () => 1, charge: async () => 2 },
    capabilities: ['graceful-drain'],
    connections: [
      {
        kind: 'model',
        reference: { scope: 'scope-1', id: 'model-1' },
        summary: { label: 'Primary model', availability: 'available' },
      },
    ],
  }));
  const summary = await value.adapter.advertise({
    signal: new AbortController().signal,
    currentAuthority: () => ({ ok: true }),
  });
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), {
    version: 1,
    kind: 'worker-registration-request',
    installationId: 'installation-1',
    bindingId: 'binding-1',
    workerId: 'worker-1',
    engine: { kind: 'temporal', namespace: 'default', taskQueue: 'payments' },
    runtime: { name: 'node', version: process.versions.node },
    sdkVersion: '1.26.0',
    deployment: { name: 'payments', buildId: 'build-1' },
    activities: ['charge', 'hold'],
    concurrency: 2,
    capabilities: ['graceful-drain'],
    connections: [
      {
        kind: 'model',
        reference: { scope: 'scope-1', id: 'model-1' },
        summary: { label: 'Primary model', availability: 'available' },
      },
    ],
  });
});

test('only accepted local Activities are registered and admitted', async (context) => {
  const value = harness(context, {}, () => ({
    activities: { charge: async () => 1, unaccepted: async () => 2 },
  }));
  const register = value.api.register;
  value.api.register = async (registration, call) => {
    const response = await register(registration, call);
    return { ...response, acceptedActivities: ['charge'] } as typeof response;
  };
  const worker = await ready(value);
  assert.deepEqual(Object.keys(worker.options.activities!), ['charge']);
  const answer = await value.adapter.admit(request(value, 'unaccepted'), {
    signal: new AbortController().signal,
    currentAuthority: () => ({ ok: true }),
  });
  assert.deepEqual(answer, {
    admitted: false,
    outcome: 'unavailable',
    reason: 'activity_not_accepted',
  });
});

test('a retry keeps its operation and a task without an identity is refused', async (context) => {
  const operations: string[] = [];
  const value = harness(context, {}, () => ({
    activities: {
      charge: async () => {
        operations.push(currentWorkerAttempt()!.operationId);
      },
    },
  }));
  const worker = await ready(value);
  await worker.deliver('charge', { attempt: 1 });
  await worker.deliver('charge', { attempt: 2 });
  await worker.deliver('charge', { activityId: '2' });
  await worker.deliver('charge', { standalone: { activityRunId: 'run-2' } });
  assert.equal(operations[0], operations[1]);
  assert.equal(new Set(operations).size, 3);
  assert.match(operations[0]!, /^activity-[0-9a-f]{64}$/);
  await assert.rejects(
    worker.deliver('charge', { standalone: {} }),
    refused('unsafe_request'),
  );
  assert.equal(currentWorkerAttempt(), undefined);
});

test('the adapter runs only a task its Worker polled', async (context) => {
  const value = harness(context);
  await ready(value);
  await assert.rejects(
    value.adapter.start(
      request(value),
      { engineActivityId: '1', attemptNumber: 1 },
      {
        signal: new AbortController().signal,
        currentAuthority: () => ({ ok: true }),
      },
    ),
    failedWith('not_polled'),
  );
});

test('a wait for a stop reports the Worker that stopped, not its replacement', async (context) => {
  const value = harness(context);
  await ready(value);
  const stopping = value.adapter.stopWorker();
  // Queued before the wait, so the replacement starts first.
  const restarted = value.adapter.startWorker();
  const stopped = await value.adapter.untilStopped();
  assert.equal(stopped.state, 'stopped');
  assert.equal(stopped.stopReason, 'requested');
  assert.equal(stopped.registration?.generation, 1);
  await stopping;
  await until('a Worker', () => value.workers[1]?.runState === 'RUNNING');
  value.workers[1]!.polling = true;
  await restarted;
  assert.equal(value.adapter.status().registration?.generation, 2);
});

test('a revoked identity refuses received tasks and shuts the Worker down', async (context) => {
  let calls = 0;
  const value = harness(context, {}, () => ({
    activities: { charge: async () => ++calls },
  }));
  const worker = await ready(value);
  value.state.revoked = true;
  await assert.rejects(worker.deliver('charge'), refused('grant_revoked'));
  const status = await value.adapter.untilStopped();
  assert.equal(status.stopReason, 'grant_revoked');
  assert.equal(worker.runState, 'STOPPED');
  assert.equal(calls, 0);
  value.state.revoked = false;
  await ready(value);
  assert.equal(value.adapter.status().registration?.generation, 2);
});

test('lost authority stops an idle Worker', async (context) => {
  const cases: [string, string, (value: ReturnType<typeof harness>) => void][] =
    [
      [
        'superseded',
        'generation_changed',
        (value) => (value.state.lifecycle = 'superseded'),
      ],
      [
        'removed',
        'worker_not_active',
        (value) => (value.state.lifecycle = 'removed'),
      ],
      [
        'draining',
        'worker_draining',
        (value) => (value.state.lifecycle = 'draining'),
      ],
      [
        'expired freshness',
        'heartbeat_stale',
        (value) => (value.clock.now += 3_001),
      ],
    ];
  for (const [name, reason, lose] of cases)
    await context.test(name, async (inner) => {
      const value = harness(inner);
      await ready(value);
      await until(
        'a ready heartbeat',
        () => value.state.heartbeats.at(-1)?.state === 'ready',
      );
      lose(value);
      assert.equal((await value.adapter.untilStopped()).stopReason, reason);
      assert.equal(value.workers[0]!.runState, 'STOPPED');
    });
});

test('a rejected or unanswered heartbeat ends the session', async (context) => {
  await context.test('rejected before readiness', async (inner) => {
    const value = harness(inner);
    value.state.rejectHeartbeats = true;
    await assert.rejects(
      value.adapter.startWorker(),
      failedWith('authority_lost'),
    );
    assert.equal(value.adapter.status().stopReason, 'heartbeat_rejected');
  });
  await context.test('rejected', async (inner) => {
    const value = harness(inner);
    await ready(value);
    value.state.rejectHeartbeats = true;
    assert.equal(
      (await value.adapter.untilStopped()).stopReason,
      'heartbeat_rejected',
    );
  });
  await context.test(
    'unanswered beyond the freshness window',
    async (inner) => {
      const value = harness(inner);
      value.state.hangHeartbeats = true;
      await ready(value);
      // The receiver's snapshot still calls the record fresh: only the Worker knows.
      const snapshot = value.api.readSnapshot;
      const registeredAt = value.clock.now;
      value.api.readSnapshot = () => ({ ...snapshot(), now: registeredAt });
      value.clock.now += 3_001;
      assert.equal(
        (await value.adapter.untilStopped()).stopReason,
        'heartbeat_stale',
      );
    },
  );
  await context.test('unsupported response version', async (inner) => {
    const value = harness(inner);
    await ready(value);
    value.api.heartbeat = async () => ({ version: 2 }) as never;
    assert.equal(
      (await value.adapter.untilStopped()).stopReason,
      'invalid_heartbeat_response',
    );
  });
});

test('a drain finishes running work and takes no new request', async (context) => {
  const release = Promise.withResolvers<void>();
  let authority: unknown;
  const value = harness(context, {}, () => ({
    activities: {
      charge: async () => 1,
      hold: async () => {
        await release.promise;
        authority = currentWorkerAttempt()!.currentAuthority();
        return 'done';
      },
    },
  }));
  const worker = await ready(value);
  const running = worker.deliver('hold');
  await until('the attempt', () => value.adapter.status().inFlight === 1);
  let stopped = false;
  const draining = value.adapter
    .drain({
      signal: new AbortController().signal,
      currentAuthority: () => ({ ok: true }),
    })
    .then(() => (stopped = true));
  assert.equal(value.adapter.status().state, 'draining');
  assert.equal(value.adapter.localPermission(), 'disabled');
  await until(
    'a draining heartbeat',
    () => value.state.heartbeats.at(-1)?.state === 'draining',
  );
  await assert.rejects(
    worker.deliver('charge', { activityId: '2' }),
    refused('worker_draining'),
  );
  assert.equal(stopped, false);
  release.resolve();
  assert.equal(await running, 'done');
  await draining;
  assert.deepEqual(authority, { ok: true });
  assert.equal(worker.runState, 'STOPPED');
});

test('cancel and a drain deadline abort the running attempt', async (context) => {
  let operationId = '';
  const value = harness(context, {}, () => ({
    activities: {
      hold: async () => {
        const attempt = currentWorkerAttempt()!;
        operationId = attempt.operationId;
        await new Promise((_resolve, reject) =>
          attempt.signal.addEventListener('abort', () =>
            reject(attempt.signal.reason),
          ),
        );
      },
    },
  }));
  const worker = await ready(value);
  const adapterContext = {
    signal: new AbortController().signal,
    currentAuthority: () => ({ ok: true as const }),
  };
  const cancelled = assert.rejects(worker.deliver('hold'), (error) => {
    assert.equal((error as { type?: string }).type, 'WorkerAttemptCancelled');
    assert.equal((error as { nonRetryable?: boolean }).nonRetryable, false);
    return true;
  });
  await until('the attempt', () => operationId !== '');
  await value.adapter.cancel('unknown', adapterContext);
  await value.adapter.cancel(operationId, adapterContext);
  await cancelled;

  operationId = '';
  const temporal = new AbortController();
  const temporalCancellation = assert.rejects(
    worker.deliver('hold', { cancellationSignal: temporal.signal }),
    { name: 'AbortError' },
  );
  await until('the attempt', () => operationId !== '');
  temporal.abort();
  await temporalCancellation;

  operationId = '';
  const overdue = assert.rejects(worker.deliver('hold'));
  await until('the attempt', () => operationId !== '');
  const deadline = new AbortController();
  const drain = assert.rejects(
    value.adapter.drain({ ...adapterContext, signal: deadline.signal }),
  );
  deadline.abort();
  await Promise.all([drain, overdue]);
});

test('a failed Worker disables local permission', async (context) => {
  const value = harness(context);
  const worker = await ready(value);
  worker.failure = new Error('poller lost');
  assert.equal(
    (await value.adapter.untilStopped()).stopReason,
    'worker_failed',
  );
  assert.equal(value.adapter.localPermission(), 'disabled');
});

test('running work keeps authority through a receiver drain, not a rejection', async (context) => {
  for (const [name, expected] of [
    ['receiver drain', true],
    ['rejected heartbeat during a drain', false],
  ] as const)
    await context.test(name, async (inner) => {
      const release = Promise.withResolvers<void>();
      let allowed: boolean | undefined;
      const value = harness(inner, {}, () => ({
        activities: {
          hold: async () => {
            await release.promise;
            allowed = currentWorkerAttempt()!.currentAuthority().ok;
          },
        },
      }));
      const worker = await ready(value);
      const running = worker.deliver('hold');
      await until('the attempt', () => value.adapter.status().inFlight === 1);
      if (expected) value.state.lifecycle = 'draining';
      else {
        value.state.rejectHeartbeats = true;
        void value.adapter.stopWorker();
        await until(
          'a draining heartbeat',
          () => value.state.heartbeats.at(-1)?.state === 'draining',
        );
      }
      await until(
        'the drain',
        () => value.adapter.status().state === 'draining',
      );
      release.resolve();
      await running;
      assert.equal(allowed, expected);
      await value.adapter.untilStopped();
    });
});

test('a shutdown signal that stops the SDK Worker ends the session', async (context) => {
  const value = harness(context);
  const worker = await ready(value);
  worker.shutdown();
  assert.equal(
    (await value.adapter.untilStopped()).stopReason,
    'worker_stopped',
  );
  assert.equal(value.adapter.localPermission(), 'disabled');
});

test('stopping while the SDK Worker is being created releases it', async (context) => {
  const created = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const workers = fakeWorkers();
  const value = harness(context);
  const adapter = createCustomerWorkerAdapter(value.options, {
    createWorker: async (options) => {
      created.resolve();
      await gate.promise;
      return workers.createWorker(options);
    },
    now: () => value.clock.now,
    sdkVersion: '1.26.0',
    pollMilliseconds: 1,
    engineReachable: async () => true,
    engineProbeMilliseconds: 1,
  });
  const started = assert.rejects(adapter.startWorker(), failedWith('stopped'));
  await created.promise;
  const stopped = adapter.stopWorker();
  gate.resolve();
  await Promise.all([started, stopped]);
  assert.equal(workers.workers.length, 1);
  assert.equal(workers.workers[0]!.runState, 'STOPPED');
  assert.equal(adapter.status().state, 'stopped');
});

const adapterContext = {
  signal: new AbortController().signal,
  currentAuthority: () => ({ ok: true as const }),
};

/** An Activity held until `release`, recording its authority at that point. */
function holding(context: TestContext) {
  const release = Promise.withResolvers<void>();
  const observed: { authority?: boolean } = {};
  // Registered first, so a failed assertion cannot leave the stop waiting.
  context.after(() => release.resolve());
  const value = harness(context, {}, () => ({
    activities: {
      charge: async () => 1,
      hold: async () => {
        await release.promise;
        observed.authority = currentWorkerAttempt()!.currentAuthority().ok;
      },
    },
  }));
  return { value, release, observed };
}

test('an SDK shutdown with work in flight stops advertising at once', async (context) => {
  const { value, release, observed } = holding(context);
  const worker = await ready(value);
  const running = worker.deliver('hold');
  await until('the attempt', () => value.adapter.status().inFlight === 1);
  // What the SDK does on SIGTERM and on an unexpected error.
  worker.shutdown();
  assert.equal(value.adapter.localPermission(), 'disabled');
  assert.equal(value.adapter.status().state, 'draining');
  assert.equal(value.adapter.status().stopReason, 'worker_stopped');
  assert.equal(
    (await value.adapter.admit(request(value), adapterContext)).admitted,
    false,
  );
  assert.equal(
    selectWorkerCandidate(request(value), value.api.readSnapshot()).ok,
    false,
  );
  await until(
    'a draining heartbeat',
    () => value.state.heartbeats.at(-1)?.state === 'draining',
  );
  release.resolve();
  await running;
  assert.equal(observed.authority, true);
  await value.adapter.untilStopped();
});

test('an SDK shutdown is reported even when nothing asks', async (context) => {
  const { value, release } = holding(context);
  // This receiver's view never calls back into the adapter, and no heartbeat is
  // due, so only the adapter's own watch can notice.
  value.state.localPermission = () => 'enabled';
  value.state.intervalMilliseconds = 60_000;
  const worker = await ready(value);
  const running = worker.deliver('hold');
  await until('the attempt', () => value.adapter.status().inFlight === 1);
  worker.shutdown();
  await until(
    'a draining heartbeat',
    () => value.state.heartbeats.at(-1)?.state === 'draining',
  );
  release.resolve();
  await running;
  await value.adapter.untilStopped();
});

test('a heartbeat the host asks for reports an SDK shutdown', async (context) => {
  const value = harness(context);
  const worker = await ready(value);
  const { registrationId, generation } = value.adapter.status().registration!;
  worker.shutdown();
  // Asked before the adapter's watch can have run.
  const heartbeat = await value.adapter.heartbeat(
    registrationId,
    generation,
    adapterContext,
  );
  assert.equal(heartbeat.state, 'draining');
});

test('a failure that follows an SDK shutdown is reported as a failure', async (context) => {
  const { value, release } = holding(context);
  const worker = await ready(value);
  const running = worker.deliver('hold');
  await until('the attempt', () => value.adapter.status().inFlight === 1);
  worker.shutdown();
  assert.equal(value.adapter.status().stopReason, 'worker_stopped');
  worker.failure = new Error('core failed');
  assert.equal(
    (await value.adapter.untilStopped()).stopReason,
    'worker_failed',
  );
  release.resolve();
  await running;
});

test('heartbeats keep a slow start inside the freshness window', async (context) => {
  const value = harness(context);
  const started = value.adapter.startWorker();
  for (const count of [1, 2]) {
    await until('a heartbeat', () => value.state.heartbeats.length === count);
    // Each step is inside the 3 second window. Both together are not.
    await delay(5);
    value.clock.now += 2_000;
  }
  assert.equal(value.adapter.status().state, 'starting');
  value.workers[0]!.polling = true;
  await started;
  assert.equal(value.adapter.status().state, 'ready');
});

test('a resent heartbeat answered as stale keeps the registration', async (context) => {
  const value = harness(context);
  const heartbeat = value.api.heartbeat;
  let answers = 0;
  value.api.heartbeat = async (report, call) => {
    await heartbeat(report, call);
    // The transport resends: the receiver already applied the first copy.
    const resent = await heartbeat(report, call);
    answers++;
    return resent;
  };
  await ready(value);
  await until('two answers', () => answers === 2);
  assert.equal(value.adapter.status().state, 'ready');
});

test('a heartbeat overtaken by one the host delivered keeps the registration', async (context) => {
  const value = harness(context);
  const gate = Promise.withResolvers<void>();
  const heartbeat = value.api.heartbeat;
  let answered = false;
  value.api.heartbeat = async (report, call) => {
    await gate.promise;
    const response = await heartbeat(report, call);
    answered = true;
    return response;
  };
  await ready(value);
  const { registrationId, generation } = value.adapter.status().registration!;
  const later = await value.adapter.heartbeat(
    registrationId,
    generation,
    adapterContext,
  );
  await heartbeat(later, { signal: adapterContext.signal });
  gate.resolve();
  await until('the overtaken answer', () => answered);
  await delay(5);
  assert.equal(value.adapter.status().state, 'ready');
});

test('a snapshot that cannot be read once stops nothing', async (context) => {
  let calls = 0;
  const value = harness(context, {}, () => ({
    activities: { charge: async () => ++calls },
  }));
  const worker = await ready(value);
  const snapshot = value.api.readSnapshot;
  let failures = 0;
  const failOnce = () => {
    failures = 0;
    value.api.readSnapshot = () => {
      if (failures++) return snapshot();
      throw new Error('token=enrollment-secret');
    };
  };
  // While idle.
  failOnce();
  await until('later reads', () => failures > 3);
  assert.equal(value.adapter.status().state, 'ready');
  // At admission: the task is refused for this attempt only.
  failOnce();
  await assert.rejects(
    worker.deliver('charge'),
    refused('authority_unreadable'),
  );
  assert.equal(value.adapter.status().state, 'ready');
  assert.equal(calls, 0);
  await worker.deliver('charge');
  assert.equal(calls, 1);
});

test('a snapshot unreadable beyond the freshness window stops the Worker', async (context) => {
  const value = harness(context);
  await ready(value);
  let reads = 0;
  value.api.readSnapshot = () => {
    reads++;
    throw new Error('unreadable');
  };
  await until('failed reads', () => reads > 3);
  assert.equal(value.adapter.status().state, 'ready');
  // One jump ends both windows, reads and heartbeats. The unread view is named.
  value.clock.now += 3_001;
  assert.equal(
    (await value.adapter.untilStopped()).stopReason,
    'authority_unreadable',
  );
});

test('one failed read after the heartbeat window ends is a stale heartbeat', async (context) => {
  const value = harness(context);
  value.state.hangHeartbeats = true;
  // The receiver's snapshot still calls the record fresh: only the Worker knows.
  const snapshot = value.api.readSnapshot;
  const registeredAt = value.clock.now;
  let reads = 0;
  const readable = () => {
    reads++;
    return { ...snapshot(), now: registeredAt };
  };
  value.api.readSnapshot = readable;
  await ready(value);
  value.clock.now += 2_900;
  const before = reads;
  await until('a late successful read', () => reads > before);
  value.api.readSnapshot = () => {
    throw new Error('unreadable');
  };
  value.clock.now += 101;
  assert.equal(
    (await value.adapter.untilStopped()).stopReason,
    'heartbeat_stale',
  );
});

test('any successful read restarts the unreadable window', async (context) => {
  const release = Promise.withResolvers<void>();
  context.after(() => release.resolve());
  let attempt: ReturnType<typeof currentWorkerAttempt>;
  const value = harness(context, {}, () => ({
    activities: {
      hold: async () => {
        attempt = currentWorkerAttempt();
        await release.promise;
      },
    },
  }));
  // No interval elapses: a change of connection sends the later heartbeat.
  value.state.intervalMilliseconds = 60_000;
  const worker = await ready(value);
  const running = worker.deliver('hold');
  await until('the attempt', () => attempt !== undefined);
  const snapshot = value.api.readSnapshot;
  let failures = 0;
  const unreadable = () => {
    failures++;
    throw new Error('unreadable');
  };
  value.api.readSnapshot = unreadable;
  // The contract has no reason for an unreadable view, so none is granted.
  assert.deepEqual(attempt!.currentAuthority(), {
    ok: false,
    outcome: 'revoked',
    reason: 'grant_revoked',
  });
  value.clock.now += 2_900;
  // Only the Activity's own read succeeds. It is synchronous, so no idle read
  // can take its place.
  value.api.readSnapshot = snapshot;
  assert.equal(attempt!.currentAuthority().ok, true);
  value.api.readSnapshot = unreadable;
  const sent = value.state.heartbeats.length;
  value.state.engineReachable = false;
  await until('a later heartbeat', () => value.state.heartbeats.length > sent);
  value.state.engineReachable = true;
  await until(
    'the reconnection',
    () => value.adapter.status().state === 'ready',
  );
  value.clock.now += 101;
  const before = failures;
  await until(
    'later failed reads or a stop',
    () => failures > before + 3 || value.adapter.status().state !== 'ready',
  );
  assert.equal(value.adapter.status().stopReason, undefined);
  value.api.readSnapshot = snapshot;
  release.resolve();
  await running;
});

test('a lost Temporal connection withdraws eligibility until it returns', async (context) => {
  const { value, release, observed } = holding(context);
  value.state.intervalMilliseconds = 60_000;
  const worker = await ready(value);
  const running = worker.deliver('hold');
  await until('the attempt', () => value.adapter.status().inFlight === 1);
  value.state.engineReachable = false;
  await until(
    'the disconnection',
    () => value.adapter.status().state === 'disconnected',
  );
  assert.equal(value.adapter.localPermission(), 'disabled');
  assert.equal(
    selectWorkerCandidate(request(value), value.api.readSnapshot()).ok,
    false,
  );
  await until(
    'a heartbeat that takes no work',
    () => value.state.heartbeats.at(-1)?.state === 'busy',
  );
  release.resolve();
  await running;
  // The outcome of running work is still the Activity's to report.
  assert.equal(observed.authority, true);
  value.state.engineReachable = true;
  await until(
    'the reconnection',
    () => value.adapter.status().state === 'ready',
  );
  assert.equal(value.adapter.localPermission(), 'enabled');
  await until(
    'a ready heartbeat',
    () => value.state.heartbeats.at(-1)?.state === 'ready',
  );
  assert.equal(value.workers.length, 1);
});

test('cancellation never changes whether a failure may be retried', async (context) => {
  const declined = ApplicationFailure.nonRetryable('card declined', 'Declined');
  class CardDeclinedError extends Error {
    override name = 'CardDeclinedError';
  }
  for (const failure of [declined, new CardDeclinedError('card declined')])
    await context.test(failure.name, async (inner) => {
      const release = Promise.withResolvers<void>();
      inner.after(() => release.resolve());
      const value = harness(inner, {}, () => ({
        activities: {
          hold: async () => {
            await release.promise;
            throw failure;
          },
        },
      }));
      const worker = await ready(value);
      const running = assert.rejects(
        worker.deliver('hold'),
        (error) => error === failure,
      );
      await until('the attempt', () => value.adapter.status().inFlight === 1);
      const drain = assert.rejects(
        value.adapter.drain({
          ...adapterContext,
          signal: AbortSignal.abort(),
        }),
      );
      release.resolve();
      await Promise.all([drain, running]);
    });
});

test('a connection check that never answers counts as lost', async (context) => {
  const value = harness(context);
  await ready(value);
  value.state.hangEngineProbe = true;
  await until(
    'the disconnection',
    () => value.adapter.status().state === 'disconnected',
  );
  value.state.hangEngineProbe = false;
  await until(
    'the reconnection',
    () => value.adapter.status().state === 'ready',
  );
});

test('a stop before the SDK Worker is running shuts it down once it is', async (context) => {
  type Harness = ReturnType<typeof harness>;
  const cases: [string, string, (value: Harness) => unknown][] = [
    ['stopWorker', 'requested', (value) => void value.adapter.stopWorker()],
    [
      'a revoked grant',
      'grant_revoked',
      (value) => (value.state.revoked = true),
    ],
    [
      'a rejected heartbeat',
      'heartbeat_rejected',
      (value) => (value.state.rejectHeartbeats = true),
    ],
  ];
  for (const [name, reason, stop] of cases)
    for (const timing of ['during creation', 'after run returned'] as const)
      await context.test(`${name}, ${timing}`, async (inner) => {
        const creation = Promise.withResolvers<void>();
        const plugin = Promise.withResolvers<void>();
        const workers = fakeWorkers();
        // Registered first, so a Worker left running cannot hang the cleanup.
        inner.after(async () => {
          creation.resolve();
          plugin.resolve();
          await delay(5);
          for (const worker of workers.workers)
            if (worker.runState === 'RUNNING') worker.shutdown();
        });
        const value = harness(inner);
        const answer = Promise.withResolvers<void>();
        const heartbeat = value.api.heartbeat;
        value.api.heartbeat = async (report, call) => {
          await answer.promise;
          return heartbeat(report, call);
        };
        let creating = false;
        let returned = false;
        const adapter = createCustomerWorkerAdapter(value.options, {
          createWorker: async (options) => {
            creating = true;
            if (timing === 'during creation') await creation.promise;
            const worker = await workers.createWorker(options);
            worker.deferred = plugin.promise;
            const run = worker.run.bind(worker);
            worker.run = () => {
              returned = true;
              return run();
            };
            return worker;
          },
          now: () => value.clock.now,
          sdkVersion: '1.26.0',
          pollMilliseconds: 1,
          engineReachable: async () => true,
          engineProbeMilliseconds: 1,
        });
        const started = adapter.startWorker();
        started.catch(() => {});
        await until('the start', () =>
          timing === 'during creation' ? creating : returned,
        );
        stop({ ...value, adapter });
        answer.resolve();
        await until(
          'the stop',
          () => adapter.status().stopReason !== undefined,
        );
        creation.resolve();
        await until('run', () => returned);
        await delay(5);
        assert.equal(workers.workers[0]!.runState, 'INITIALIZED');
        plugin.resolve();
        await until(
          'the shutdown',
          () => workers.workers[0]!.runState === 'STOPPED',
        );
        await assert.rejects(started, TemporalWorkerError);
        assert.equal((await adapter.untilStopped()).stopReason, reason);
      });
});

test('a heartbeat only ever answered as stale ends at the freshness window', async (context) => {
  const value = harness(context);
  // No interval elapses: a change of connection sends the later heartbeat.
  value.state.intervalMilliseconds = 60_000;
  const sentAt: number[] = [];
  value.api.heartbeat = async () => {
    sentAt.push(value.clock.now);
    return {
      version: 1,
      kind: 'worker-heartbeat-response',
      outcome: 'rejected',
      code: 'stale_sequence',
    };
  };
  // The receiver's snapshot still calls the record fresh: only the Worker knows.
  const snapshot = value.api.readSnapshot;
  const registeredAt = value.clock.now;
  value.api.readSnapshot = () => ({ ...snapshot(), now: registeredAt });
  await ready(value);
  value.clock.now += 2_000;
  value.state.engineReachable = false;
  await until('a later stale answer', () => sentAt.at(-1) === value.clock.now);
  await delay(5);
  assert.equal(value.adapter.status().stopReason, undefined);
  value.clock.now += 2_000;
  await until('the stop', () => value.adapter.status().state === 'stopped');
  assert.equal(value.adapter.status().stopReason, 'heartbeat_stale');
});

test('becoming ready and stopping are each reported at once', async (context) => {
  const { value, release } = holding(context);
  // No interval elapses, so each later heartbeat is one a change caused.
  value.state.intervalMilliseconds = 60_000;
  const reported = () => value.state.heartbeats.at(-1)?.state;
  const started = value.adapter.startWorker();
  await until('the first heartbeat', () => reported() === 'busy');
  await until('a Worker', () => value.workers[0]?.runState === 'RUNNING');
  value.workers[0]!.polling = true;
  await started;
  await until('a ready heartbeat', () => reported() === 'ready');
  const running = value.workers[0]!.deliver('hold');
  await until('the attempt', () => value.adapter.status().inFlight === 1);
  const stopped = value.adapter.stopWorker();
  await until('a draining heartbeat', () => reported() === 'draining');
  release.resolve();
  await Promise.all([running, stopped]);
});

test('a delivered task shows the connection has returned', async (context) => {
  const value = harness(context);
  const worker = await ready(value);
  value.state.engineReachable = false;
  await until(
    'the disconnection',
    () => value.adapter.status().state === 'disconnected',
  );
  // The service still does not answer the check, but it did deliver a task.
  assert.equal(await worker.deliver('charge', { args: [7] }), 7);
});

test('a snapshot unreadable between registration and the first poll stops nothing', async (context) => {
  const value = harness(context);
  const snapshot = value.api.readSnapshot;
  let reads = 0;
  value.api.readSnapshot = () => {
    // Only the read right after registration decides a start on its own.
    if (reads++ === 0) return snapshot();
    if (reads <= 5) throw new Error('unreadable');
    return snapshot();
  };
  const started = value.adapter.startWorker();
  await until('a Worker', () => value.workers[0]?.runState === 'RUNNING');
  await until('later reads', () => reads > 6);
  assert.equal(value.adapter.status().state, 'starting');
  value.workers[0]!.polling = true;
  await started;
  assert.equal(value.adapter.status().state, 'ready');
});

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { inspect } from 'node:util';
import { ApplicationFailure, CancelledFailure } from '@temporalio/common';
import {
  createCustomerActivityGuard,
  customerActivityFailureTypes,
  CustomerProviderRejection,
  type CustomerActivityBinding,
  type CustomerActivityVerification,
  type CustomerActivityVerdict,
  type CustomerConnectionRequest,
  type CustomerProviderSend,
} from '../src/server/customer-authorization.js';
import { currentWorkerAttempt } from '../src/server/customer-worker.js';
import type {
  // @ts-expect-error not exported
  CustomerActivityGuard as UnexportedGuard,
  // @ts-expect-error not exported
  CustomerActivityRefusalReason as UnexportedReason,
  // @ts-expect-error not exported
  CustomerProviderSend as UnexportedSend,
} from '../src/server/worker.js';
import { harness, ready, until } from './fixtures/customer-worker-harness.js';

const reference = { scope: 'scope-1', id: 'connection-1' };
const canary = {
  credential: 'canary-credential-7f3a',
  verifier: 'canary-verifier-91bc',
  provider: 'canary-provider-55de',
  input: 'canary-input-20aa',
};

type Input = { amount: number };
type Mutable<Value> = { -readonly [Key in keyof Value]: Value[Key] };
type Send = (request: CustomerProviderSend<Input, string>) => Promise<string>;

/** A strict parser: any other key is refused. */
function parseInput(input: unknown): Input {
  const { amount, ...extra } = input as Record<string, unknown>;
  if (typeof amount !== 'number' || Object.keys(extra).length)
    throw new Error(`refused input ${inspect(input)}`);
  return { amount };
}

/** One Worker hosting a guarded `charge` Activity, with every call counted. */
async function guarded(context: TestContext) {
  const calls = {
    verifications: [] as CustomerActivityVerification[],
    resolutions: [] as CustomerConnectionRequest[],
    sends: [] as CustomerProviderSend<Input, string>[],
  };
  const approved: Mutable<CustomerActivityBinding> = {
    namespace: 'default',
    activityName: 'charge',
    principal: 'owner',
    scope: 'scope-1',
    installationId: 'installation-1',
    connection: { reference, revision: 3 },
  };
  const hooks = {
    parse: parseInput as (input: unknown) => Input | Promise<Input>,
    verify: async (
      _request: CustomerActivityVerification,
    ): Promise<CustomerActivityVerdict> => ({
      ok: true,
      binding: Object.assign({ note: canary.verifier }, approved),
    }),
    resolve: async (
      _request: CustomerConnectionRequest,
    ): Promise<string | undefined> => canary.credential,
    send: (async ({ input }) => `charged ${input.amount}`) as Send,
    /** Runs inside the attempt, before the guard does. */
    before: () => {},
    /** The Activity body. `dispatch` is one guarded provider call. */
    body: (dispatch: () => Promise<string>): Promise<string> => dispatch(),
  };
  const guard = createCustomerActivityGuard<string>({
    verify: (request) => {
      calls.verifications.push(request);
      return hooks.verify(request);
    },
    resolveConnection: (request) => {
      calls.resolutions.push(request);
      return hooks.resolve(request);
    },
  });
  const operation = (input: unknown) => ({
    input,
    parseInput: (value: unknown) => hooks.parse(value),
    send: (request: CustomerProviderSend<Input, string>) => {
      calls.sends.push(request);
      return hooks.send(request);
    },
  });
  const charge = async (input: unknown) => {
    hooks.before();
    return hooks.body(() => guard.dispatch(operation(input)));
  };
  const value = harness(context, {}, () => ({
    activities: { charge },
    capabilities: ['cancellation', 'graceful-drain'],
    connections: [
      {
        kind: 'model',
        reference,
        summary: { label: 'Fixture', availability: 'available' },
      },
    ],
  }));
  value.state.connections.push({
    reference,
    revision: 3,
    status: 'available',
  });
  const worker = await ready(value);
  // The heartbeat sent on readiness must land before a test moves the clock.
  await until(
    'a ready heartbeat',
    () => value.state.heartbeats.at(-1)?.state === 'ready',
  );
  const deliver = (
    input: Parameters<typeof worker.deliver>[1] = { args: [{ amount: 7 }] },
  ) => worker.deliver('charge', input);
  return { ...value, approved, hooks, calls, operation, worker, deliver };
}

type Guarded = Awaited<ReturnType<typeof guarded>>;

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ApplicationFailure, inspect(error));
    return error;
  }
  return assert.fail('Expected the attempt to fail');
}

const { refused, unavailable, providerRejection, outcomeUnknown } =
  customerActivityFailureTypes;

/** Change what the verifier approves. */
const approving =
  (change: Partial<CustomerActivityBinding>) => (value: Guarded) =>
    Object.assign(value.approved, change);

type Refusal = {
  name: string;
  reason: string;
  retryable: boolean;
  resolverCalls?: 1;
  input?: unknown;
  arrange?(value: Guarded): void;
};

const final = { retryable: false };
const later = { retryable: true };

const refusals: Refusal[] = [
  {
    name: 'an expired session',
    reason: 'heartbeat_stale',
    ...later,
    arrange: (value) =>
      (value.hooks.before = () => {
        const last = value.state.records.length - 1;
        value.state.records[last] = {
          ...value.state.records[last]!,
          lastSeenAt: 0,
        };
      }),
  },
  {
    name: 'a session this process has not kept alive for a whole window',
    reason: 'local_permission_disabled',
    ...later,
    arrange: (value) => (value.hooks.before = () => (value.clock.now += 3_001)),
  },
  {
    name: 'a superseded session',
    reason: 'generation_changed',
    ...later,
    arrange: (value) =>
      (value.hooks.before = () => (value.state.lifecycle = 'superseded')),
  },
  {
    name: 'an unreadable snapshot',
    reason: 'authority_unreadable',
    ...later,
    arrange: (value) =>
      (value.hooks.before = () => (value.state.unreadable = true)),
  },
  {
    name: 'a changed principal',
    reason: 'grant_principal_mismatch',
    ...final,
    arrange: approving({ principal: 'someone-else' }),
  },
  {
    name: 'a wrong scope',
    reason: 'grant_scope_mismatch',
    ...final,
    arrange: approving({ scope: 'scope-2' }),
  },
  {
    name: 'a wrong Namespace',
    reason: 'namespace_mismatch',
    ...final,
    arrange: approving({ namespace: 'other' }),
  },
  {
    name: 'a wrong execution location',
    reason: 'installation_changed',
    ...final,
    arrange: approving({ installationId: 'installation-2' }),
  },
  {
    name: 'an operation that is not permitted',
    reason: 'grant_activity_missing',
    ...final,
    arrange: approving({ activityName: 'refund' }),
  },
  {
    name: 'an unavailable verifier',
    reason: 'verifier_unavailable',
    ...later,
    arrange: (value) =>
      (value.hooks.verify = async () => {
        throw new Error(canary.verifier);
      }),
  },
  {
    name: 'a verifier answer that is not a binding',
    reason: 'verifier_unavailable',
    ...later,
    arrange: (value) =>
      (value.hooks.verify = async () =>
        ({ ok: true, binding: {} }) as CustomerActivityVerdict),
  },
  {
    name: 'a verifier reason outside the fixed set',
    reason: 'verifier_unavailable',
    ...later,
    arrange: (value) =>
      (value.hooks.verify = async () =>
        ({ ok: false, reason: canary.verifier }) as never),
  },
  {
    name: 'a connection the receiver does not know',
    reason: 'connection_unknown',
    ...final,
    arrange: (value) =>
      (value.hooks.before = () => {
        value.state.grantedConnections = [reference];
        value.state.connections.length = 0;
      }),
  },
  {
    name: 'a connection the grant does not list',
    reason: 'grant_connection_missing',
    ...final,
    arrange: approving({
      connection: {
        reference: { scope: 'scope-1', id: 'another' },
        revision: 3,
      },
    }),
  },
  {
    name: 'a connection the local resolver has no entry for',
    reason: 'connection_unknown',
    ...final,
    resolverCalls: 1,
    arrange: (value) => (value.hooks.resolve = async () => undefined),
  },
  {
    name: 'an unavailable resolver',
    reason: 'resolver_unavailable',
    ...later,
    resolverCalls: 1,
    arrange: (value) =>
      (value.hooks.resolve = async () => {
        throw new Error(canary.credential);
      }),
  },
  {
    name: 'a changed revision',
    reason: 'connection_revision_changed',
    ...final,
    arrange: approving({ connection: { reference, revision: 2 } }),
  },
  {
    name: 'an offline connection',
    reason: 'connection_offline',
    ...later,
    arrange: (value) =>
      (value.state.connections[0] = {
        ...value.state.connections[0]!,
        status: 'offline',
      }),
  },
  {
    name: 'an exhausted connection',
    reason: 'connection_exhausted',
    ...later,
    arrange: (value) =>
      (value.state.connections[0] = {
        ...value.state.connections[0]!,
        status: 'exhausted',
      }),
  },
  {
    name: 'a billing source the grant does not list',
    reason: 'grant_billing_missing',
    ...final,
    arrange: approving({ billingIntent: 'another-account' }),
  },
  {
    name: 'invalid input',
    reason: 'invalid_input',
    ...final,
    input: { amount: 7, providerUrl: canary.input },
  },
  {
    name: 'a revoked grant',
    reason: 'grant_revoked',
    ...final,
    arrange: (value) =>
      (value.hooks.before = () => (value.state.revoked = true)),
  },
  {
    name: 'a refusal from the verifier',
    reason: 'grant_revoked',
    ...final,
    arrange: (value) =>
      (value.hooks.verify = async () => ({
        ok: false,
        reason: 'grant_revoked',
      })),
  },
];

test('refusal table: a failure type, a retry rule and no provider call', async (context) => {
  for (const row of refusals)
    await context.test(row.name, async (inner) => {
      const value = await guarded(inner);
      row.arrange?.(value);
      const failure = await failureOf(
        value.deliver({ args: [row.input ?? { amount: 7 }] }),
      );
      assert.equal(failure.type, row.retryable ? unavailable : refused);
      assert.equal(failure.nonRetryable, !row.retryable);
      assert.deepEqual(failure.details, [row.reason]);
      assert.equal(failure.cause, undefined);
      assert.equal(value.calls.resolutions.length, row.resolverCalls ?? 0);
      assert.equal(value.calls.sends.length, 0);
      const exposed = inspect(failure, { depth: 10 });
      for (const secret of Object.values(canary))
        assert.ok(!exposed.includes(secret), secret);
      inner.diagnostic(
        `${row.name}: ${failure.type} ${row.reason} retryable=${row.retryable} resolver=${value.calls.resolutions.length} provider=${value.calls.sends.length}`,
      );
    });
});

test('a call outside an adapter attempt is refused', async (context) => {
  let calls = 0;
  const guard = createCustomerActivityGuard({
    verify: async () => assert.fail('verified'),
    resolveConnection: async () => assert.fail('resolved'),
  });
  const failure = await failureOf(
    guard.dispatch({ input: {}, parseInput, send: async () => ++calls }),
  );
  assert.equal(failure.type, refused);
  assert.equal(failure.nonRetryable, true);
  assert.deepEqual(failure.details, ['outside_attempt']);
  assert.equal(calls, 0);
  context.diagnostic(
    `a call outside an adapter attempt: ${failure.type} outside_attempt retryable=false resolver=0 provider=${calls}`,
  );
});

test('a valid operation is verified twice and sent once', async (context) => {
  const value = await guarded(context);
  value.approved.billingIntent = 'team';
  value.state.billingIntents.push('team');
  assert.equal(await value.deliver(), 'charged 7');
  assert.equal(value.calls.sends.length, 1);
  const [first, second] = value.calls.verifications;
  const { signal: _signal, ...identity } = first!;
  assert.match(identity.operationId, /^activity-[0-9a-f]{64}$/);
  assert.deepEqual(identity, {
    namespace: 'default',
    workflowId: 'order',
    runId: 'run-1',
    activityName: 'charge',
    attemptNumber: 1,
    operationId: identity.operationId,
    phase: 'authorization',
  });
  assert.equal(second!.phase, 'dispatch');
  assert.equal(second!.operationId, identity.operationId);
  const [resolution] = value.calls.resolutions;
  assert.deepEqual(resolution, {
    reference,
    revision: 3,
    billingIntent: 'team',
    operationId: identity.operationId,
    signal: resolution!.signal,
  });
  const [send] = value.calls.sends;
  assert.deepEqual(send!.input, { amount: 7 });
  assert.equal(send!.credential, canary.credential);
  assert.equal(send!.idempotencyKey, identity.operationId);
});

test('a standalone Activity has no Workflow ID', async (context) => {
  const value = await guarded(context);
  await value.deliver({
    args: [{ amount: 1 }],
    standalone: { activityRunId: 'activity-run-1' },
  });
  assert.equal('workflowId' in value.calls.verifications[0]!, false);
  assert.equal(value.calls.verifications[0]!.runId, 'activity-run-1');
});

test('the attempt names the execution it belongs to', async (context) => {
  const value = await guarded(context);
  let seen: unknown;
  value.hooks.before = () => (seen = currentWorkerAttempt());
  await value.deliver({ args: [{ amount: 1 }], attempt: 4 });
  const { namespace, workflowId, runId, activityName, attemptNumber } =
    seen as NonNullable<ReturnType<typeof currentWorkerAttempt>>;
  assert.deepEqual(
    { namespace, workflowId, runId, activityName, attemptNumber },
    {
      namespace: 'default',
      workflowId: 'order',
      runId: 'run-1',
      activityName: 'charge',
      attemptNumber: 4,
    },
  );
});

test('authority lost while the resolver is pending stops the send', async (context) => {
  const rows: [string, string, (value: Guarded) => void][] = [
    ['revoked grant', 'grant_revoked', (value) => (value.state.revoked = true)],
    [
      'changed revision',
      'connection_revision_changed',
      (value) =>
        (value.state.connections[0] = {
          ...value.state.connections[0]!,
          revision: 4,
        }),
    ],
    [
      'rebound connection',
      'connection_revision_changed',
      (value) => {
        value.approved.connection = { reference, revision: 4 };
        value.state.connections[0] = {
          ...value.state.connections[0]!,
          revision: 4,
        };
      },
    ],
    [
      'changed billing source',
      'binding_changed',
      (value) => {
        value.approved.billingIntent = 'team';
        value.state.billingIntents.push('team');
      },
    ],
  ];
  for (const [name, reason, change] of rows)
    await context.test(name, async (inner) => {
      const value = await guarded(inner);
      value.hooks.resolve = async () => {
        change(value);
        return canary.credential;
      };
      const failure = await failureOf(value.deliver());
      assert.deepEqual(failure.details, [reason]);
      assert.equal(failure.nonRetryable, true);
      assert.equal(value.calls.resolutions.length, 1);
      assert.equal(value.calls.sends.length, 0);
    });
});

test('authority is checked again after the verifier claims the send', async (context) => {
  const value = await guarded(context);
  const approve = value.hooks.verify;
  value.hooks.verify = async (request) => {
    if (request.phase === 'dispatch') value.state.revoked = true;
    return approve(request);
  };
  const failure = await failureOf(value.deliver());
  assert.deepEqual(failure.details, ['grant_revoked']);
  assert.equal(value.calls.sends.length, 0);
});

test('a send the verifier already claimed is an unknown outcome', async (context) => {
  const value = await guarded(context);
  value.hooks.verify = async () => ({
    ok: false,
    reason: 'already_dispatched',
  });
  const failure = await failureOf(value.deliver());
  assert.equal(failure.type, outcomeUnknown);
  assert.equal(failure.nonRetryable, true);
  assert.equal(value.calls.sends.length, 0);
});

test('every attempt and a restarted Worker ask the verifier again', async (context) => {
  const value = await guarded(context);
  await value.deliver();
  await value.deliver({ args: [{ amount: 7 }], attempt: 2 });
  await value.adapter.stopWorker();
  const restarted = await ready(value);
  await restarted.deliver('charge', { args: [{ amount: 7 }], attempt: 3 });
  assert.deepEqual(
    value.calls.verifications.map(
      ({ attemptNumber, phase }) => `${attemptNumber} ${phase}`,
    ),
    [1, 2, 3].flatMap((attempt) => [
      `${attempt} authorization`,
      `${attempt} dispatch`,
    ]),
  );
});

test('after a new consent only a newly admitted operation is sent', async (context) => {
  const value = await guarded(context);
  // Each operation stays bound to the consent it was admitted under.
  const admitted = new Map<string, number>();
  let consent = 3;
  value.hooks.verify = async ({ operationId }) => {
    const revision = admitted.get(operationId) ?? consent;
    admitted.set(operationId, revision);
    return {
      ok: true,
      binding: { ...value.approved, connection: { reference, revision } },
    };
  };
  const connection = value.state.connections[0]!;
  value.state.connections[0] = { ...connection, status: 'revoked' };
  const revoked = await failureOf(value.deliver());
  assert.deepEqual(revoked.details, ['connection_revoked']);
  consent = 4;
  value.state.connections[0] = { ...connection, revision: 4 };
  const stale = await failureOf(value.deliver());
  assert.deepEqual(stale.details, ['connection_revision_changed']);
  assert.equal(value.calls.sends.length, 0);
  await value.deliver({ args: [{ amount: 7 }], activityId: '2' });
  assert.equal(value.calls.sends.length, 1);
});

/** A provider request that ends only when its signal aborts. */
const hanging: Send = ({ signal }) =>
  new Promise((_, reject) =>
    signal.addEventListener('abort', () =>
      reject(new Error(canary.provider, { cause: signal.reason })),
    ),
  );

test('an abort or a lost response after the send is a final unknown outcome', async (context) => {
  const rows: [string, (value: Guarded, temporal: AbortController) => void][] =
    [
      [
        'Temporal cancellation',
        (_value, temporal) =>
          temporal.abort(new CancelledFailure('CANCEL_REQUESTED')),
      ],
      [
        'cancel',
        (value) =>
          void value.adapter.cancel(value.calls.sends[0]!.idempotencyKey, {
            signal: new AbortController().signal,
            currentAuthority: () => ({ ok: true }),
          }),
      ],
      [
        'drain',
        (value) => {
          const deadline = new AbortController();
          void value.adapter
            .drain({
              signal: deadline.signal,
              currentAuthority: () => ({ ok: true }),
            })
            .catch(() => {});
          deadline.abort();
        },
      ],
    ];
  for (const [name, abort] of rows)
    await context.test(name, async (inner) => {
      const value = await guarded(inner);
      value.hooks.send = hanging;
      const temporal = new AbortController();
      const attempt = failureOf(
        value.deliver({
          args: [{ amount: 7 }],
          cancellationSignal: temporal.signal,
        }),
      );
      await until('the send', () => value.calls.sends.length === 1);
      abort(value, temporal);
      const failure = await attempt;
      assert.equal(failure.type, outcomeUnknown);
      assert.equal(failure.nonRetryable, true);
      assert.equal(failure.cause, undefined);
      assert.ok(!inspect(failure).includes(canary.provider));
      assert.equal(value.calls.sends.length, 1);
    });
  await context.test('a lost response', async (inner) => {
    const value = await guarded(inner);
    value.hooks.send = async () => {
      throw new Error(canary.provider);
    };
    const failure = await failureOf(value.deliver());
    assert.equal(failure.type, outcomeUnknown);
    assert.equal(failure.nonRetryable, true);
    assert.equal(failure.cause, undefined);
    assert.ok(!inspect(failure).includes(canary.provider));
  });
});

test('an abort after the send does not wait for the provider', async (context) => {
  const rows: [string, Send][] = [
    ['never settles', () => new Promise<never>(() => {})],
    ['answers late', async () => 'charged anyway'],
  ];
  for (const [name, answer] of rows)
    await context.test(name, async (inner) => {
      const value = await guarded(inner);
      const temporal = new AbortController();
      value.hooks.send = (request) => {
        temporal.abort(new CancelledFailure('CANCEL_REQUESTED'));
        return answer(request);
      };
      const failure = await failureOf(
        value.deliver({
          args: [{ amount: 7 }],
          cancellationSignal: temporal.signal,
        }),
      );
      assert.equal(failure.type, outcomeUnknown);
      assert.equal(failure.nonRetryable, true);
      assert.equal(value.calls.sends.length, 1);
    });
});

test('an abort before the send cancels the attempt and sends nothing', async (context) => {
  for (const stage of [
    'parser',
    'authorization',
    'resolver',
    'dispatch',
  ] as const)
    await context.test(stage, async (inner) => {
      const value = await guarded(inner);
      const temporal = new AbortController();
      const reason = new CancelledFailure('CANCEL_REQUESTED');
      // The pending call ignores its signal and never answers.
      const stall = () => {
        temporal.abort(reason);
        return new Promise<never>(() => {});
      };
      const approve = value.hooks.verify;
      if (stage === 'parser') value.hooks.parse = stall;
      else if (stage === 'resolver') value.hooks.resolve = stall;
      else
        value.hooks.verify = (request) =>
          request.phase === stage ? stall() : approve(request);
      await assert.rejects(
        value.deliver({
          args: [{ amount: 7 }],
          cancellationSignal: temporal.signal,
        }),
        (error) => error === reason,
      );
      assert.equal(value.calls.sends.length, 0);
    });
});

test('a provider rejection keeps only its retry flag', async (context) => {
  for (const retryable of [true, false])
    await context.test(`retryable=${retryable}`, async (inner) => {
      const value = await guarded(inner);
      value.hooks.send = async () => {
        throw Object.assign(new CustomerProviderRejection({ retryable }), {
          message: canary.provider,
        });
      };
      const failure = await failureOf(value.deliver());
      assert.equal(failure.type, providerRejection);
      assert.equal(failure.nonRetryable, !retryable);
      assert.equal(failure.cause, undefined);
      assert.ok(!inspect(failure).includes(canary.provider));
    });
});

/** How many verifications, resolutions and sends the Activity has made. */
const made = ({ calls }: Guarded) => [
  calls.verifications.length,
  calls.resolutions.length,
  calls.sends.length,
];

test('one attempt makes at most one provider call', async (context) => {
  const rows: [string, (value: Guarded) => Guarded['hooks']['body']][] = [
    [
      'a second call after the first answered',
      () => async (dispatch) => {
        await dispatch();
        return dispatch();
      },
    ],
    [
      'two calls at once',
      () => async (dispatch) => {
        const [first, second] = await Promise.allSettled([
          dispatch(),
          dispatch(),
        ]);
        assert.equal(first.status, 'fulfilled');
        assert.equal(second.status, 'rejected');
        throw second.reason;
      },
    ],
    [
      'a second call through another guard',
      (value) => async (dispatch) => {
        await dispatch();
        return createCustomerActivityGuard<string>({
          verify: async () => assert.fail('verified'),
          resolveConnection: async () => assert.fail('resolved'),
        }).dispatch(value.operation({ amount: 9 }));
      },
    ],
    [
      'a second call after the provider rejected the first',
      (value) => {
        value.hooks.send = async () => {
          throw new CustomerProviderRejection({ retryable: true });
        };
        return async (dispatch) => {
          await dispatch().catch(() => {});
          return dispatch();
        };
      },
    ],
  ];
  for (const [name, body] of rows)
    await context.test(name, async (inner) => {
      const value = await guarded(inner);
      value.hooks.body = body(value);
      const failure = await failureOf(value.deliver());
      assert.equal(failure.type, outcomeUnknown);
      assert.equal(failure.nonRetryable, true);
      assert.deepEqual(failure.details, ['already_dispatched']);
      assert.deepEqual(made(value), [2, 1, 1]);
    });
});

test('a call refused before the send does not use up the attempt', async (context) => {
  const value = await guarded(context);
  value.hooks.body = async (dispatch) => {
    value.approved.principal = 'someone-else';
    await assert.rejects(dispatch());
    value.approved.principal = 'owner';
    return dispatch();
  };
  assert.equal(await value.deliver(), 'charged 7');
  assert.equal(value.calls.sends.length, 1);
});

test('a call that overlaps one that sends nothing shares its answer', async (context) => {
  type Row = {
    name: string;
    type: string;
    retryable: boolean;
    reason: string;
    /** Make every call fail before its send, and return the repair. */
    breaks(value: Guarded): () => void;
  };
  const verifying =
    (answer: () => Promise<CustomerActivityVerdict>) => (value: Guarded) => {
      const approve = value.hooks.verify;
      value.hooks.verify = answer;
      return () => void (value.hooks.verify = approve);
    };
  const rows: Row[] = [
    {
      name: 'an unavailable verifier',
      type: unavailable,
      retryable: true,
      reason: 'verifier_unavailable',
      breaks: verifying(async () => {
        throw new Error(canary.verifier);
      }),
    },
    {
      name: 'an offline connection',
      type: unavailable,
      retryable: true,
      reason: 'connection_offline',
      breaks: verifying(async () => ({
        ok: false,
        reason: 'connection_offline',
      })),
    },
    {
      name: 'a changed principal',
      type: refused,
      retryable: false,
      reason: 'grant_principal_mismatch',
      breaks: (value) => {
        value.approved.principal = 'someone-else';
        return () => void (value.approved.principal = 'owner');
      },
    },
    {
      name: 'no resolver entry',
      type: refused,
      retryable: false,
      reason: 'connection_unknown',
      breaks: (value) => {
        const resolve = value.hooks.resolve;
        value.hooks.resolve = async () => undefined;
        return () => void (value.hooks.resolve = resolve);
      },
    },
  ];
  for (const row of rows)
    await context.test(row.name, async (inner) => {
      const value = await guarded(inner);
      const mend = row.breaks(value);
      // A second guard shares the attempt, and never asks its own host.
      const other = createCustomerActivityGuard<string>({
        verify: async () => assert.fail('verified'),
        resolveConnection: async () => assert.fail('resolved'),
      });
      value.hooks.body = async (dispatch) => {
        const answers = await Promise.allSettled([
          dispatch(),
          dispatch(),
          other.dispatch(value.operation({ amount: 9 })),
        ]);
        for (const answer of answers) {
          assert.equal(answer.status, 'rejected');
          const failure = (answer as PromiseRejectedResult).reason;
          assert.equal(failure.type, row.type);
          assert.equal(failure.nonRetryable, !row.retryable);
          assert.deepEqual(failure.details, [row.reason]);
        }
        assert.equal(value.calls.sends.length, 0);
        mend();
        return dispatch();
      };
      assert.equal(await value.deliver(), 'charged 7');
      assert.equal(value.calls.sends.length, 1);
    });
});

test('an abort before the send cancels every overlapping call', async (context) => {
  const value = await guarded(context);
  const temporal = new AbortController();
  const reason = new CancelledFailure('CANCEL_REQUESTED');
  value.hooks.resolve = () => {
    temporal.abort(reason);
    return new Promise<never>(() => {});
  };
  value.hooks.body = async (dispatch) => {
    const answers = await Promise.allSettled([dispatch(), dispatch()]);
    assert.deepEqual(answers, [
      { status: 'rejected', reason },
      { status: 'rejected', reason },
    ]);
    throw reason;
  };
  await assert.rejects(
    value.deliver({
      args: [{ amount: 7 }],
      cancellationSignal: temporal.signal,
    }),
    (error) => error === reason,
  );
  assert.equal(value.calls.sends.length, 0);
});

// Waiting for the call that holds the attempt, from inside it, would never end.
test('a call made from a host callback before the send does not wait', async (context) => {
  for (const stage of ['parser', 'verifier', 'resolver'] as const)
    for (const sends of [true, false])
      await context.test(`${stage}, sends=${sends}`, async (inner) => {
        const value = await guarded(inner);
        let nested: unknown;
        let dispatch: () => Promise<string>;
        const call = async () => {
          if (nested !== undefined) return;
          nested = 'calling';
          // One turn of the event loop: a refusal at once beats it.
          nested = await Promise.race([
            dispatch().catch((error: unknown) => error),
            new Promise((resolve) => setImmediate(resolve, 'waited')),
          ]);
        };
        const { verify, resolve } = value.hooks;
        value.hooks.verify = async (request) => {
          if (stage === 'verifier') await call();
          return !sends && request.phase === 'dispatch'
            ? { ok: false, reason: 'grant_revoked' }
            : verify(request);
        };
        if (stage === 'resolver')
          value.hooks.resolve = async (request) => {
            await call();
            return resolve(request);
          };
        value.hooks.body = (outer) => {
          dispatch = outer;
          if (stage !== 'parser') return outer();
          const guard = createCustomerActivityGuard<string>({
            verify: value.hooks.verify,
            resolveConnection: value.hooks.resolve,
          });
          return guard.dispatch({
            ...value.operation({ amount: 7 }),
            parseInput: async (input) => {
              await call();
              return parseInput(input);
            },
          });
        };
        if (sends) assert.equal(await value.deliver(), 'charged 7');
        else {
          const failure = await failureOf(value.deliver());
          assert.deepEqual(failure.details, ['grant_revoked']);
        }
        assert.ok(nested instanceof ApplicationFailure, inspect(nested));
        assert.equal(nested.type, refused);
        assert.equal(nested.nonRetryable, true);
        assert.deepEqual(nested.details ?? [], []);
        assert.equal(value.calls.sends.length, sends ? 1 : 0);
      });
});

// The async context outlives the callback, so it cannot alone mark a nested call.
test('a call a host callback leaves running past the send reports it', async (context) => {
  const stages = ['parser', 'authorization', 'resolver', 'dispatch'] as const;
  for (const stage of stages)
    for (const answered of [false, true])
      await context.test(`${stage}, answered=${answered}`, async (inner) => {
        const value = await guarded(inner);
        const released = Promise.withResolvers<void>();
        let detached: Promise<ApplicationFailure> | undefined;
        let dispatch: () => Promise<string>;
        const leave = (at: (typeof stages)[number]) => {
          if (at !== stage) return;
          detached ??= released.promise.then(() => failureOf(dispatch()));
        };
        const { verify, resolve } = value.hooks;
        value.hooks.verify = async (request) => {
          leave(request.phase);
          return verify(request);
        };
        value.hooks.resolve = async (request) => {
          leave('resolver');
          return resolve(request);
        };
        // The later call runs while the provider answers, or after it has.
        value.hooks.send = async () => {
          if (!answered) {
            released.resolve();
            await detached;
          }
          return 'charged';
        };
        value.hooks.body = async (outer) => {
          dispatch = outer;
          const guard = createCustomerActivityGuard<string>({
            verify: value.hooks.verify,
            resolveConnection: value.hooks.resolve,
          });
          const result = await guard.dispatch({
            ...value.operation({ amount: 7 }),
            parseInput: (input) => {
              leave('parser');
              return parseInput(input);
            },
          });
          released.resolve();
          const failure = await detached!;
          assert.equal(failure.type, outcomeUnknown);
          assert.equal(failure.nonRetryable, true);
          assert.deepEqual(failure.details, ['already_dispatched']);
          return result;
        };
        assert.equal(await value.deliver(), 'charged');
        assert.equal(value.calls.sends.length, 1);
      });
});

test('a call that outlives its attempt sends nothing', async (context) => {
  const rows = ['started after it', 'under way across it'] as const;
  for (const name of rows)
    for (const settles of ['returns', 'throws'] as const)
      await context.test(`${name}, the Activity ${settles}`, async (inner) => {
        const value = await guarded(inner);
        const released = Promise.withResolvers<void>();
        const resolve = value.hooks.resolve;
        value.hooks.resolve = async (request) => {
          await released.promise;
          return resolve(request);
        };
        let late: Promise<ApplicationFailure> | undefined;
        value.hooks.body = async (dispatch) => {
          late = failureOf(
            name === 'under way across it'
              ? dispatch()
              : released.promise.then(dispatch),
          );
          if (settles === 'throws') throw new Error('Activity failure');
          return 'returned';
        };
        await value.deliver().catch(() => {});
        released.resolve();
        const failure = await late!;
        assert.equal(failure.type, refused);
        assert.deepEqual(failure.details, ['outside_attempt']);
        assert.equal(value.calls.sends.length, 0);
      });
});

test('a call made after an attempt that sent reports the send', async (context) => {
  const value = await guarded(context);
  const released = Promise.withResolvers<void>();
  let late: Promise<ApplicationFailure> | undefined;
  value.hooks.body = async (dispatch) => {
    const result = await dispatch();
    late = failureOf(released.promise.then(dispatch));
    return result;
  };
  assert.equal(await value.deliver(), 'charged 7');
  released.resolve();
  const failure = await late!;
  assert.equal(failure.type, outcomeUnknown);
  assert.deepEqual(failure.details, ['already_dispatched']);
  assert.equal(value.calls.sends.length, 1);
});

// The entry exports only the verifier and resolver types beside the guard. A
// directive here goes unused, failing the type check, if its name turns public.
export type { UnexportedGuard, UnexportedReason, UnexportedSend };

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import {
  SemanticEventSchema,
  semanticModelCallKey,
} from '@lostgradient/backchannel/semantic-events';
import {
  readSemanticEvent,
  verifySemanticGatewayClaim,
} from '@lostgradient/backchannel/semantic-events-v2';
import {
  createNativeSemanticProducer,
  createNativeSemanticTransport,
  nativeSemanticActivityIdentity,
  nativeSemanticModelDispatchIdentity,
  type NativeSemanticObservation,
  type NativeSemanticObservationV2,
  type SemanticEvent,
  type SemanticEventV2,
  type SemanticProducerLoss,
} from '../src/server/index.js';

const context = {
  activityId: 'operation-1',
  activityType: 'report',
  attempt: 1,
  namespace: 'fixture',
  scheduledTimestampMs: 1_767_225_600_000,
  workflowExecution: {
    workflowId: 'visitor-flow',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
};
const identity = nativeSemanticActivityIdentity('local', context)!;
const base = { identity, observationId: 'fixture-observation' };
const tool = {
  ...base,
  kind: 'tool',
  observation: { name: 'report', outcome: 'succeeded' },
} as const satisfies NativeSemanticObservation;

test('native capture is disabled without explicit configuration', () => {
  assert.equal(createNativeSemanticProducer().observe(tool), 'disabled');
});

test('captures four observation kinds and excludes application content', () => {
  const events: SemanticEvent[] = [];
  const observations = [
    {
      ...base,
      kind: 'model',
      observation: {
        provider: 'fixture',
        model: 'fixture-model',
        outcome: 'succeeded',
        outputTokens: 3,
        prompt: 'fixture-sensitive',
      },
    },
    {
      ...tool,
      observation: { ...tool.observation, arguments: 'fixture-sensitive' },
    },
    {
      ...base,
      kind: 'approval',
      observation: {
        approvalId: 'approval-1',
        decision: 'approved',
        explanation: 'fixture-sensitive',
      },
    },
    {
      ...base,
      kind: 'artifact',
      observation: {
        artifactId: 'artifact-1',
        byteLength: 42,
        contents: 'fixture-sensitive',
      },
    },
  ] as const;
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      events.push(event);
      return true;
    },
  });
  for (const observation of observations) {
    assert.equal(producer.observe(observation), 'captured');
  }
  assert.deepEqual(
    events.map((event) => event.kind),
    ['model', 'tool', 'approval', 'artifact'],
  );
  assert.ok(
    events.every(
      (event) =>
        event.identity.execution?.reference.runId ===
        context.workflowExecution.runId,
    ),
  );
  assert.equal(new Set(events.map((event) => event.eventId)).size, 4);
  assert.deepEqual(
    events.map((event) => event.sequence),
    [1, 2, 3, 4],
  );
  assert.ok(!JSON.stringify(events).includes('fixture-sensitive'));
});

test('captures a new Activity attempt and a Continue-As-New successor distinctly', () => {
  const retry = nativeSemanticActivityIdentity('local', {
    ...context,
    attempt: 2,
  });
  const successor = nativeSemanticActivityIdentity('local', {
    ...context,
    workflowExecution: {
      ...context.workflowExecution,
      runId: '01a25560-21bf-74f5-a0e1-1c75c7cacd80',
    },
  });
  assert.equal(identity.operation?.id, retry?.operation?.id);
  assert.notEqual(identity.attempt?.id, retry?.attempt?.id);
  assert.notEqual(identity.operation?.id, successor?.operation?.id);
  assert.notEqual(
    identity.execution.reference.runId,
    successor?.execution.reference.runId,
  );
  assert.equal(
    nativeSemanticActivityIdentity('local', {
      activityId: 'standalone',
      activityType: 'report',
      attempt: 1,
      namespace: 'fixture',
      scheduledTimestampMs: context.scheduledTimestampMs,
    }),
    undefined,
  );
});

test('reports sink refusal and restores capture without reusing a sequence', () => {
  const events: SemanticEvent[] = [];
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      if (event.sequence === 1) throw new Error('sink unavailable');
      if (event.sequence === 2) return false;
      events.push(event);
      return true;
    },
  });
  assert.equal(producer.observe({ ...tool, observationId: '' }), 'invalid');
  assert.equal(producer.observe(tool), 'dropped');
  assert.equal(producer.observe(tool), 'dropped');
  assert.equal(producer.observe({ ...tool, phase: 'provisional' }), 'captured');
  assert.deepEqual(
    events.map(({ phase, sequence }) => ({ phase, sequence })),
    [{ phase: 'provisional', sequence: 3 }],
  );
});

test('preserves the released Activity operation and attempt IDs', () => {
  const operationId =
    '2d76513eeb535b97e3d0599b89b809a2470ed156ef75deb9ffca3d30daa4310a';
  assert.equal(identity.operation?.id, operationId);
  assert.equal(identity.attempt?.id, `${operationId}:1`);
  const retry = nativeSemanticActivityIdentity('local', {
    ...context,
    attempt: 2,
  });
  assert.equal(retry?.operation?.id, operationId);
  assert.equal(retry?.attempt?.id, `${operationId}:2`);
});

test('distinguishes concurrent calls, dispatches and Activity retries', () => {
  const keys = { callKey: 'summarize', dispatchKey: 'request-1' };
  const first = nativeSemanticModelDispatchIdentity('local', context, keys)!;
  assert.deepEqual(
    nativeSemanticModelDispatchIdentity('local', context, keys),
    first,
  );

  const secondDispatch = nativeSemanticModelDispatchIdentity('local', context, {
    ...keys,
    dispatchKey: 'request-2',
  })!;
  assert.deepEqual(secondDispatch.identity, first.identity);
  assert.notEqual(secondDispatch.dispatchId, first.dispatchId);

  const concurrentCall = nativeSemanticModelDispatchIdentity('local', context, {
    ...keys,
    callKey: 'classify',
  })!;
  assert.notEqual(
    concurrentCall.identity.operation.id,
    first.identity.operation.id,
  );
  assert.notEqual(
    concurrentCall.identity.attempt.id,
    first.identity.attempt.id,
  );
  assert.notEqual(concurrentCall.dispatchId, first.dispatchId);

  const retry = nativeSemanticModelDispatchIdentity(
    'local',
    { ...context, attempt: 2 },
    keys,
  )!;
  assert.deepEqual(retry.identity.operation, first.identity.operation);
  assert.deepEqual(retry.identity.execution, first.identity.execution);
  assert.notEqual(retry.identity.attempt.id, first.identity.attempt.id);
  assert.notEqual(retry.dispatchId, first.dispatchId);
});

test('scopes model dispatches to their exact Activity and supports explicit cross-Run correlation', () => {
  const keys = {
    callKey: 'summarize',
    dispatchKey: 'request-1',
    crossRunCorrelationKey: 'business-operation-1',
  };
  const first = nativeSemanticModelDispatchIdentity('local', context, keys)!;
  const parallel = nativeSemanticModelDispatchIdentity(
    'local',
    { ...context, activityId: 'operation-2' },
    keys,
  )!;
  const namespace = nativeSemanticModelDispatchIdentity(
    'local',
    { ...context, namespace: 'another-namespace' },
    keys,
  )!;
  const connection = nativeSemanticModelDispatchIdentity(
    'other',
    context,
    keys,
  )!;
  const successorContext = {
    ...context,
    workflowExecution: {
      ...context.workflowExecution,
      runId: '01a25560-21bf-74f5-a0e1-1c75c7cacd80',
    },
  };
  const successor = nativeSemanticModelDispatchIdentity(
    'local',
    successorContext,
    keys,
  )!;
  const identities = [first, parallel, namespace, connection, successor];
  assert.equal(
    new Set(identities.map((dispatch) => dispatch.dispatchId)).size,
    identities.length,
  );
  assert.equal(
    new Set(identities.map((dispatch) => dispatch.identity.operation.id)).size,
    identities.length,
  );

  assert.ok(first.crossRunCorrelationId);
  assert.equal(successor.crossRunCorrelationId, first.crossRunCorrelationId);
  assert.notEqual(namespace.crossRunCorrelationId, first.crossRunCorrelationId);
  assert.notEqual(
    connection.crossRunCorrelationId,
    first.crossRunCorrelationId,
  );

  const { callKey, dispatchKey } = keys;
  assert.equal(
    nativeSemanticModelDispatchIdentity('local', successorContext, {
      callKey,
      dispatchKey,
    })?.crossRunCorrelationId,
    undefined,
  );
  assert.equal(
    nativeSemanticModelDispatchIdentity(
      'local',
      { ...context, workflowExecution: undefined },
      keys,
    ),
    undefined,
  );
});

function released<Content>(name: string): Content {
  const entry = import.meta
    .resolve('@lostgradient/backchannel/semantic-events');
  const file = new URL(`../src/__fixtures__/${name}.json`, entry);
  return JSON.parse(readFileSync(file, 'utf8')) as Content;
}

/** A released event as the observation a native Activity would report. */
function asObservation(event: SemanticEvent | SemanticEventV2) {
  return {
    kind: event.kind,
    observation: event.observation,
    identity,
    observationId: event.observationId,
    phase: event.phase,
  } as NativeSemanticObservationV2 & NativeSemanticObservation;
}

function revisionTwo(receiverVersions: readonly number[] | undefined) {
  const events: (SemanticEvent | SemanticEventV2)[] = [];
  const omitted: (readonly string[])[] = [];
  const losses: [SemanticProducerLoss, number][] = [];
  const options = {
    capture: 'metadata' as const,
    receiverVersions,
    accept(event: SemanticEvent | SemanticEventV2) {
      events.push(event);
      return true;
    },
    onDowngrade: (fields: readonly string[]) => omitted.push(fields),
    onLoss: (reason: SemanticProducerLoss, count: number) =>
      losses.push([reason, count]),
  };
  return {
    events,
    omitted,
    losses,
    options,
    producer: createNativeSemanticProducer(options),
  };
}

const unknownUsage = {
  inputTokens: { source: 'unknown' },
  outputTokens: { source: 'unknown' },
  cachedInputTokens: { source: 'unknown' },
  reasoningTokens: { source: 'unknown' },
} as const;
const modelObservation = {
  provider: 'fixture-provider',
  model: 'fixture-model',
  outcome: 'succeeded',
  billing: 'api-key',
  purpose: 'model-inference',
  senderClaim: { runtime: 'local' },
  usage: unknownUsage,
} as const;
const model = {
  ...base,
  kind: 'model',
  observation: modelObservation,
} as const satisfies NativeSemanticObservationV2;

function evidence(
  kind:
    | 'provider-response'
    | 'provider-usage-report'
    | 'gateway-record'
    | 'host-meter'
    | 'price-catalog',
) {
  return [{ kind, reference: { scope: 'fixture', id: 'evidence-1' } }];
}

function ingest() {
  const revisions: number[] = [];
  const losses: string[] = [];
  const transport = createNativeSemanticTransport({
    endpoint: 'https://fixture.invalid/ingest',
    token: 'fixture-token',
    onLoss: (reason) => losses.push(reason),
    async fetch(_url, request) {
      const { events } = JSON.parse(String(request?.body)) as {
        events: { eventId: string }[];
      };
      for (const input of events) {
        const read = readSemanticEvent(input);
        assert.ok(read.ok);
        revisions.push(read.revision);
      }
      return Response.json({
        version: 1,
        acknowledgements: events.map(({ eventId }) => ({
          eventId,
          status: 'accepted',
        })),
      });
    },
  });
  return { transport, revisions, losses };
}

const releasedV2 = released<SemanticEventV2[]>('semantic-events-v2');

test('passes the released revision 2 fixtures to a revision 2 receiver unchanged', async () => {
  const { producer, events, omitted } = revisionTwo([1, 2]);
  for (const fixture of releasedV2) {
    assert.equal(producer.observe(asObservation(fixture)), 'captured');
  }
  assert.deepEqual(
    events.map(({ version, kind, phase, observationId, observation }) => ({
      version,
      kind,
      phase,
      observationId,
      observation,
    })),
    releasedV2.map(({ version, kind, phase, observationId, observation }) => ({
      version,
      kind,
      phase,
      observationId,
      observation,
    })),
  );
  assert.deepEqual(omitted, []);

  const { transport, revisions, losses } = ingest();
  for (const item of [...releasedV2, ...events]) {
    assert.ok(readSemanticEvent(item).ok);
  }
  for (const item of releasedV2) assert.equal(transport.accept(item), true);
  await transport.flush();
  assert.deepEqual(
    revisions,
    releasedV2.map(() => 2),
  );
  assert.deepEqual(losses, []);
});

test('keeps released revision 1 fixtures and outcomes unchanged', async () => {
  const fixtures = released<SemanticEvent[]>('semantic-events-v1');
  const outcomes = released<{
    tools: { name: string; outcome: 'failed' }[];
    approvals: { approvalId: string; decision: 'denied' }[];
  }>('semantic-event-outcomes-v1');
  const observations = [
    ...fixtures.map(asObservation),
    ...outcomes.tools.map((observation) => ({
      ...base,
      kind: 'tool' as const,
      observation,
    })),
    ...outcomes.approvals.map((observation) => ({
      ...base,
      kind: 'approval' as const,
      observation,
    })),
  ];
  const events: SemanticEvent[] = [];
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      events.push(event);
      return true;
    },
  });
  for (const observation of observations) {
    assert.equal(producer.observe(observation), 'captured');
  }
  assert.deepEqual(
    events.map(({ observation }) => JSON.parse(JSON.stringify(observation))),
    observations.map(({ observation }) => observation),
  );
  assert.ok(events.every(({ version }) => version === 1));

  const { transport, revisions, losses } = ingest();
  for (const item of fixtures) assert.equal(transport.accept(item), true);
  await transport.flush();
  assert.deepEqual(
    revisions,
    fixtures.map(() => 1),
  );
  assert.deepEqual(losses, []);
});

test('distinguishes an unknown cost, a measured zero and a modeled value', () => {
  const { producer, events } = revisionTwo([2]);
  for (const fixture of releasedV2) producer.observe(asObservation(fixture));
  const amounts = events.flatMap((event) =>
    event.version === 2 && event.kind === 'model'
      ? [
          [
            event.observation.billing,
            event.observation.charge?.amount,
            event.observation.modeledRetailValue?.amount,
            event.observation.quota?.remaining,
          ],
        ]
      : [],
  );
  assert.deepEqual(amounts, [
    ['plan', undefined, '0.0123', '0'],
    ['plan', undefined, undefined, undefined],
    ['api-key', '0.004200', undefined, '12.50'],
    ['api-key', undefined, undefined, undefined],
    ['platform', '0', '0.0150', '99.5'],
    ['platform', undefined, undefined, undefined],
    ['none', undefined, undefined, undefined],
    ['none', undefined, undefined, undefined],
    ['plan', undefined, undefined, '62.5'],
  ]);
  const unknown = JSON.parse(JSON.stringify(events[1]!.observation));
  for (const field of ['charge', 'modeledRetailValue', 'quota']) {
    assert.ok(!(field in unknown));
  }
});

test('refuses a charge without receipt evidence', () => {
  for (const receiverVersions of [[2], [1]]) {
    const { producer, events, omitted } = revisionTwo(receiverVersions);
    for (const amount of ['0', '1.5']) {
      const charged = {
        ...modelObservation,
        charge: { basis: 'authoritative', amount, currency: 'USD' },
      } as const;
      for (const advisory of [
        undefined,
        evidence('host-meter'),
        evidence('price-catalog'),
      ]) {
        assert.equal(
          producer.observe({
            ...model,
            observation: { ...charged, evidence: advisory },
          }),
          'invalid',
        );
      }
    }
    assert.deepEqual([events, omitted], [[], []]);
    for (const kind of [
      'provider-response',
      'provider-usage-report',
      'gateway-record',
    ] as const) {
      assert.equal(
        producer.observe({
          ...model,
          observation: {
            ...modelObservation,
            charge: { basis: 'authoritative', amount: '0', currency: 'USD' },
            evidence: evidence(kind),
          },
        }),
        'captured',
      );
    }
  }
});

test('downgrades for a version 1 receiver and names each omitted field', () => {
  const measured = (tokens: number) =>
    ({ source: 'provider-reported', tokens }) as const;
  const full = {
    ...modelObservation,
    connection: { scope: 'fixture', id: 'account-1' },
    usage: {
      inputTokens: measured(0),
      outputTokens: { source: 'estimated', tokens: 7 },
      cachedInputTokens: measured(0),
      reasoningTokens: { source: 'unknown' },
    },
    charge: { basis: 'authoritative', amount: '1', currency: 'USD' },
    modeledRetailValue: { basis: 'modeled', amount: '2', currency: 'USD' },
    quota: {
      unit: 'tokens',
      remaining: '10',
      window: 'day',
      observedAt: '2026-01-01T00:00:00.000Z',
    },
    evidence: evidence('provider-response'),
  } as const;
  const always = [
    'billing',
    'purpose',
    'connection',
    'senderClaim',
    'charge',
    'modeledRetailValue',
    'quota',
    'evidence',
    'usage.cachedInputTokens',
    'usage.reasoningTokens',
  ];
  for (const receiverVersions of [undefined, [1], [1, 3], [3, 1]]) {
    const { producer, events, omitted } = revisionTwo(receiverVersions);
    assert.equal(producer.observe({ ...model, observation: full }), 'captured');
    assert.equal(
      producer.observe({ ...model, observation: full, phase: 'provisional' }),
      'captured',
    );
    assert.deepEqual(
      events.map((event) => event.version),
      [1, 1],
    );
    for (const event of events) SemanticEventSchema.parse(event);
    assert.deepEqual(
      events.map((event) => JSON.parse(JSON.stringify(event.observation))),
      [
        {
          provider: 'fixture-provider',
          model: 'fixture-model',
          outcome: 'succeeded',
          inputTokens: 0,
        },
        {
          provider: 'fixture-provider',
          model: 'fixture-model',
          outcome: 'succeeded',
        },
      ],
    );
    assert.deepEqual(omitted, [
      [...always, 'usage.outputTokens'],
      [...always, 'usage.inputTokens', 'usage.outputTokens'],
    ]);
    assert.equal(producer.observe(tool), 'captured');
    assert.equal(omitted.length, 2);
  }
});

test('downgrades every released revision 2 fixture to a valid version 1 event', () => {
  const { producer, events, omitted } = revisionTwo([1]);
  for (const fixture of releasedV2) {
    assert.equal(producer.observe(asObservation(fixture)), 'captured');
  }
  assert.equal(events.length, releasedV2.length);
  assert.equal(
    omitted.length,
    releasedV2.filter(({ kind }) => kind === 'model').length,
  );
  for (const event of events) SemanticEventSchema.parse(event);
});

test('counts an unsupported receiver and chooses the version per event', () => {
  for (const receiverVersions of [[], [3]]) {
    const { producer, events, losses, options } = revisionTwo(receiverVersions);
    assert.equal(producer.observe(model), 'unsupported-revision');
    assert.equal(events.length, 0);
    assert.deepEqual(losses, [['unsupported-revision', 1]]);

    options.receiverVersions = undefined;
    assert.equal(producer.observe(model), 'captured');
    options.receiverVersions = [1, 2];
    assert.equal(producer.observe(model), 'captured');
    assert.deepEqual(
      events.map(({ version, sequence }) => [version, sequence]),
      [
        [1, 1],
        [2, 2],
      ],
    );
    assert.equal(events[0]?.streamId, events[1]?.streamId);
  }
});

function captureConsole(t: TestContext) {
  const written: unknown[] = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => {
      written.push(values);
    });
  }
  return written;
}

test('emits no unlisted field from any level of an observation', (t) => {
  const written = captureConsole(t);
  const marker = 'fixture-sensitive';
  // Adds a marker as a value and as a key name to every object, at any depth.
  const taint = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(taint);
    if (typeof value !== 'object' || value === null) return value;
    return {
      ...Object.fromEntries(
        Object.entries(value).map(([key, nested]) => [key, taint(nested)]),
      ),
      prompt: marker,
      [marker]: { result: marker, apiKey: marker, email: marker },
    };
  };
  for (const receiverVersions of [[2], [1], []]) {
    const { producer, events, omitted, losses } = revisionTwo(receiverVersions);
    const results = releasedV2.map((fixture) => {
      const clean = asObservation(fixture);
      return producer.observe({
        ...clean,
        observation: taint(clean.observation),
        result: marker,
      } as unknown as NativeSemanticObservationV2);
    });
    assert.equal(
      new Set(results).size === 1 &&
        results[0] ===
          (receiverVersions.length ? 'captured' : 'unsupported-revision'),
      true,
    );
    assert.ok(
      !JSON.stringify([events, omitted, losses, results]).includes(marker),
    );
  }
  assert.deepEqual(written, []);
});

test('rejects content placed in a listed or identity field without repeating it', (t) => {
  const written = captureConsole(t);
  const { producer, events, omitted, losses } = revisionTwo([2]);
  const marker = 'fixture sensitive';
  for (const observation of [
    { ...modelObservation, billing: marker },
    { ...modelObservation, connection: { scope: 'fixture', id: marker } },
    { ...modelObservation, usage: marker },
    { ...modelObservation, evidence: marker },
    // Activity and dispatch IDs are hashes, which a reference refuses as secret-shaped.
    {
      ...modelObservation,
      connection: { scope: 'fixture', id: identity.operation!.id },
    },
  ]) {
    assert.equal(
      producer.observe({
        ...model,
        observation,
      } as unknown as NativeSemanticObservationV2),
      'invalid',
    );
  }
  assert.equal(
    producer.observe({
      ...model,
      identity: { ...identity, email: marker },
    } as unknown as NativeSemanticObservationV2),
    'invalid',
  );
  assert.equal(
    producer.observe({
      ...base,
      kind: 'model',
    } as unknown as NativeSemanticObservationV2),
    'invalid',
  );
  assert.deepEqual(
    [events.length, omitted.length, losses.length, written.length],
    [0, 0, 0, 0],
  );
});

test('adds no gateway verification to what the Worker claims', () => {
  const gateway = { scope: 'fixture', id: 'gateway-1' };
  const claim = {
    runtime: 'hosted',
    enforcement: { boundary: 'gateway', gateway },
  } as const;
  const verification = { status: 'verified', gateway };
  const observation = {
    ...modelObservation,
    verification,
    senderClaim: {
      ...claim,
      verification,
      verified: true,
      enforcement: { ...claim.enforcement, verification, verified: true },
    },
  };
  const { producer, events, omitted } = revisionTwo([2]);
  const reported = { ...model, observation, verification };
  assert.equal(producer.observe(reported), 'captured');
  const [event] = events as SemanticEventV2[];
  assert.deepEqual(event?.observation, {
    ...modelObservation,
    senderClaim: claim,
  });
  assert.deepEqual(Object.keys(event!).sort(), [
    'eventId',
    'identity',
    'kind',
    'observation',
    'observationId',
    'observedAt',
    'phase',
    'sequence',
    'streamId',
    'version',
  ]);
  assert.equal(
    verifySemanticGatewayClaim(event!, undefined).status,
    'unverified',
  );

  const older = revisionTwo([1]);
  assert.equal(older.producer.observe(reported), 'captured');
  assert.ok(!JSON.stringify(older.events).includes('gateway'));
  assert.ok(older.omitted[0]?.includes('senderClaim'));
  assert.equal(omitted.length, 0);
});

/** Every object inside a value, as the keys that lead to it. */
function objectPaths(value: unknown, path: string[] = []): string[][] {
  if (typeof value !== 'object' || value === null) return [];
  return [
    path,
    ...Object.entries(value).flatMap(([key, nested]) =>
      objectPaths(nested, [...path, key]),
    ),
  ];
}

test('refuses an unlisted field at each level of the identity', (t) => {
  const written = captureConsole(t);
  const marker = 'fixture-sensitive';
  const paths = objectPaths(identity);
  assert.deepEqual(paths.map((path) => path.join('.')).sort(), [
    '',
    'attempt',
    'attempt.execution',
    'attempt.execution.reference',
    'execution',
    'execution.reference',
    'operation',
    'operation.target',
    'operation.target.reference',
  ]);
  for (const path of paths) {
    // A JSON copy separates the execution object the identity shares between branches.
    const tainted = JSON.parse(JSON.stringify(identity)) as Record<
      string,
      unknown
    >;
    const level = path.reduce(
      (value, key) => value[key] as Record<string, unknown>,
      tainted,
    );
    level.email = marker;
    const events: SemanticEvent[] = [];
    const older = createNativeSemanticProducer({
      capture: 'metadata',
      accept(event) {
        events.push(event);
        return true;
      },
    });
    const input = { ...tool, identity: tainted as typeof identity };
    const results: string[] = [older.observe(input)];
    for (const receiverVersions of [[2], [1]]) {
      const newer = revisionTwo(receiverVersions);
      results.push(newer.producer.observe(input));
      assert.deepEqual(
        [newer.events, newer.omitted, newer.losses],
        [[], [], []],
      );
    }
    assert.deepEqual(
      results,
      ['invalid', 'invalid', 'invalid'],
      path.join('.'),
    );
    assert.deepEqual(events, []);
  }
  assert.deepEqual(written, []);
});

test('keeps a failing sink or callback away from the caller', () => {
  const fail = () => {
    throw new Error('fixture failure');
  };
  const options = {
    capture: 'metadata' as const,
    receiverVersions: [1],
    accept: () => true,
    onDowngrade: fail,
    onLoss: fail,
  };
  const producer = createNativeSemanticProducer(options);
  assert.equal(producer.observe(model), 'captured');
  options.receiverVersions = [];
  assert.equal(producer.observe(model), 'unsupported-revision');
  options.receiverVersions = [2];
  options.accept = fail;
  assert.equal(producer.observe(model), 'dropped');
  options.accept = () => false;
  assert.equal(producer.observe(model), 'dropped');
});

test('keeps a literal undefined receiver list on the version 1 producer', () => {
  const events: SemanticEvent[] = [];
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    receiverVersions: undefined,
    accept(event) {
      events.push(event);
      return true;
    },
  });
  const counted = {
    ...base,
    kind: 'model',
    observation: {
      provider: 'fixture-provider',
      model: 'fixture-model',
      outcome: 'succeeded',
      inputTokens: 2,
      outputTokens: 3,
    },
  } as const satisfies NativeSemanticObservation;
  assert.equal(producer.observe(counted), 'captured');
  assert.equal(producer.observe(tool), 'captured');
  assert.deepEqual(
    events.map(({ version, observation }) => ({ version, observation })),
    [
      { version: 1, observation: counted.observation },
      { version: 1, observation: tool.observation },
    ],
  );
});

test('honors an untyped receiver list that arrives without onDowngrade', () => {
  for (const { receiverVersions, result, versions } of [
    { receiverVersions: [3], result: 'unsupported-revision', versions: [] },
    { receiverVersions: [], result: 'unsupported-revision', versions: [] },
    { receiverVersions: [1], result: 'captured', versions: [1] },
    { receiverVersions: [2], result: 'captured', versions: [2] },
  ]) {
    for (const reportsLoss of [true, false]) {
      const events: (SemanticEvent | SemanticEventV2)[] = [];
      const losses: [SemanticProducerLoss, number][] = [];
      // Both overloads refuse these options, so only untyped callers pass them.
      const producer = createNativeSemanticProducer({
        capture: 'metadata',
        receiverVersions,
        accept(event: SemanticEvent | SemanticEventV2) {
          events.push(event);
          return true;
        },
        ...(reportsLoss && {
          onLoss: (reason: SemanticProducerLoss, count: number) =>
            losses.push([reason, count]),
        }),
      } as never);
      assert.equal(producer.observe(model), result);
      assert.deepEqual(
        events.map(({ version }) => version),
        versions,
      );
      assert.deepEqual(
        losses,
        reportsLoss && result === 'unsupported-revision'
          ? [['unsupported-revision', 1]]
          : [],
      );
      const [event] = events;
      if (event?.version === 2) {
        assert.deepEqual(event.observation, model.observation);
      }
    }
  }
});

test('treats an untyped receiver list that is not an array as no list', () => {
  const events: SemanticEvent[] = [];
  // Only untyped callers can pass this. The released selector reads arrays alone.
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    receiverVersions: null,
    accept(event: SemanticEvent) {
      events.push(event);
      return true;
    },
  } as never);
  assert.equal(producer.observe(tool as never), 'captured');
  assert.equal(
    producer.observe({
      ...base,
      kind: 'model',
      observation: {
        provider: 'fixture-provider',
        model: 'fixture-model',
        outcome: 'succeeded',
        inputTokens: 2,
        outputTokens: 3,
      },
    } as never),
    'captured',
  );
  assert.deepEqual(
    events.map(({ version }) => version),
    [1, 1],
  );
});

test('refuses a revision 2 observation at the version 1 producer when type-checked', () => {
  const events: SemanticEvent[] = [];
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      events.push(event);
      return true;
    },
  });
  // Untyped callers still have the extra fields stripped, as any unlisted field is.
  // @ts-expect-error A revision 2 observation would silently lose its fields here.
  assert.equal(producer.observe(model), 'captured');
  assert.deepEqual(JSON.parse(JSON.stringify(events[0]?.observation)), {
    provider: 'fixture-provider',
    model: 'fixture-model',
    outcome: 'succeeded',
  });
});

test('keeps only the observation ID when a dispatch is observed again', () => {
  const dispatch = nativeSemanticModelDispatchIdentity('local', context, {
    callKey: 'summarize',
    dispatchKey: 'request-1',
  })!;
  const events: SemanticEvent[] = [];
  const options = {
    capture: 'metadata',
    accept(event: SemanticEvent) {
      events.push(event);
      return true;
    },
  } as const;
  const observation = {
    kind: 'model',
    identity: dispatch.identity,
    observationId: dispatch.dispatchId,
    observation: {
      provider: 'fixture-provider',
      model: 'fixture-model',
      outcome: 'succeeded',
    },
  } as const;
  const producer = createNativeSemanticProducer(options);
  producer.observe(observation);
  producer.observe(observation);
  // A replacement process has its own producer.
  createNativeSemanticProducer(options).observe(observation);

  assert.equal(
    new Set(events.map(({ observationId }) => observationId)).size,
    1,
  );
  assert.equal(new Set(events.map(({ eventId }) => eventId)).size, 3);
  assert.equal(events[0]?.streamId, events[1]?.streamId);
  assert.notEqual(events[0]?.streamId, events[2]?.streamId);
  // The contract's call key includes the stream, so it matches within one producer only.
  const [first, again, replacement] = events.map((event) =>
    semanticModelCallKey('fixture-scope', {
      streamId: event.streamId,
      observationId: event.observationId,
    }),
  );
  assert.equal(first, again);
  assert.notEqual(first, replacement);
});

test('keeps the counts a caller passes on a provisional revision 1 event', () => {
  const events: SemanticEvent[] = [];
  createNativeSemanticProducer({
    capture: 'metadata',
    accept(event) {
      events.push(event);
      return true;
    },
  }).observe({
    ...base,
    kind: 'model',
    phase: 'provisional',
    observation: {
      provider: 'fixture-provider',
      model: 'fixture-model',
      outcome: 'started',
      inputTokens: 2,
      outputTokens: 1,
    },
  });
  assert.deepEqual(events[0]?.observation, {
    provider: 'fixture-provider',
    model: 'fixture-model',
    outcome: 'started',
    inputTokens: 2,
    outputTokens: 1,
  });
});

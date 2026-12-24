import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import toolchain from './toolchain.json' with { type: 'json' };

/** The newest release without revision 2. Code written for it must keep working. */
export const baselineVersion = '0.2.4';
export const registry = 'https://registry.npmjs.org/';
export const releasePackages = [
  'sempiternal-web',
  'temporal-server-linux-x64',
  'temporal-server-linux-arm64',
  'temporal-server-darwin-x64',
  'temporal-server-darwin-arm64',
];

/** Uses only what `baselineVersion` exports, so it runs against that release and the candidate. */
const baselineSource = `import assert from 'node:assert/strict';
import {
  createNativeSemanticProducer,
  nativeSemanticActivityIdentity,
  type SemanticEvent,
} from 'sempiternal-web/server';

const identity = nativeSemanticActivityIdentity('local', {
  activityId: 'model',
  activityType: 'invokeModel',
  attempt: 1,
  namespace: 'demo',
  scheduledTimestampMs: 1_767_225_600_000,
  workflowExecution: {
    workflowId: 'model-workflow',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
});
assert.ok(identity);
const observation = {
  identity,
  observationId: 'baseline-observation',
  kind: 'model' as const,
  observation: {
    provider: 'loopback',
    model: 'fixture',
    outcome: 'succeeded' as const,
    inputTokens: 12,
    outputTokens: 5,
  },
};
assert.equal(createNativeSemanticProducer().observe(observation), 'disabled');
const events: SemanticEvent[] = [];
const producer = createNativeSemanticProducer({
  capture: 'metadata',
  accept(event) {
    events.push(event);
    return true;
  },
});
assert.equal(producer.observe(observation), 'captured');
assert.equal(events.length, 1);
assert.equal(events[0]?.version, 1);
assert.deepEqual(events[0]?.observation, observation.observation);
`;

const candidateSource = `import assert from 'node:assert/strict';
import { SemanticEventSchema } from '@lostgradient/backchannel/semantic-events';
import { readSemanticEvent } from '@lostgradient/backchannel/semantic-events-v2';
import {
  createCustomerOperationRouter,
  createNativeSemanticProducer,
  createNativeSemanticTransport,
  createOperationExecutor,
  nativeSemanticModelDispatchIdentity,
  type NativeSemanticObservationV2,
  type SemanticEvent,
  type SemanticEventV2,
  type SemanticProducerLoss,
  type SemanticTransportLoss,
} from 'sempiternal-web/server';
import {
  collectorEndpoint,
  forwardTo,
  startCollector,
} from './semantic-model-collector.ts';

const dispatch = nativeSemanticModelDispatchIdentity('local', {
  activityId: 'model',
  activityType: 'invokeModel',
  attempt: 1,
  namespace: 'demo',
  scheduledTimestampMs: 1_767_225_600_000,
  workflowExecution: {
    workflowId: 'model-workflow',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
}, { callKey: 'call-1', dispatchKey: 'dispatch-1' });
assert.ok(dispatch);
// @ts-expect-error The v1 event type must reject other versions.
const unsupportedVersion: SemanticEvent['version'] = 2;
void unsupportedVersion;
const base = {
  identity: dispatch.identity,
  observationId: dispatch.dispatchId,
  kind: 'model' as const,
};
const first = {
  ...base,
  observation: {
    provider: 'loopback',
    model: 'fixture',
    outcome: 'succeeded' as const,
    inputTokens: 12,
    outputTokens: 5,
  },
};
assert.equal(createNativeSemanticProducer().observe(first), 'disabled');

const events: SemanticEvent[] = [];
const producer = createNativeSemanticProducer({
  capture: 'metadata',
  accept(event) {
    events.push(event);
    return true;
  },
});
assert.equal(producer.observe(first), 'captured');
assert.equal(events.length, 1);
const emitted = SemanticEventSchema.parse(events[0]);
assert.equal(emitted.version, 1);
assert.equal(emitted.observationId, dispatch.dispatchId);
assert.ok(emitted.kind === 'model');
assert.equal(emitted.observation.inputTokens, 12);
assert.equal(emitted.observation.outputTokens, 5);

const second: NativeSemanticObservationV2 = {
  ...base,
  observation: {
    provider: 'loopback',
    model: 'fixture',
    outcome: 'succeeded',
    billing: 'api-key',
    purpose: 'model-inference',
    senderClaim: { runtime: 'local' },
    usage: {
      inputTokens: { source: 'provider-reported', tokens: 12 },
      outputTokens: { source: 'provider-reported', tokens: 5 },
      cachedInputTokens: { source: 'unknown' },
      reasoningTokens: { source: 'unknown' },
    },
  },
};

function revisionTwo(
  receiverVersions: readonly number[],
  accept: (event: SemanticEvent | SemanticEventV2) => boolean,
) {
  const downgrades: (readonly string[])[] = [];
  const losses: [SemanticProducerLoss, number][] = [];
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    receiverVersions,
    accept,
    onDowngrade: (fields) => downgrades.push(fields),
    onLoss: (reason, count) => losses.push([reason, count]),
  });
  return { result: producer.observe(second), downgrades, losses };
}

{
  await using collector = await startCollector();
  const transportLosses: SemanticTransportLoss[] = [];
  const transport = createNativeSemanticTransport({
    endpoint: collectorEndpoint,
    token: 'fixture-token',
    fetch: forwardTo(collector.url),
    onLoss: (reason) => transportLosses.push(reason),
  });
  const current = revisionTwo([2], transport.accept);
  assert.equal(current.result, 'captured');
  assert.deepEqual(await transport.flush(), {
    delivered: 1,
    dropped: 0,
    remaining: 0,
  });
  assert.deepEqual([current.downgrades, current.losses, transportLosses], [[], [], []]);
  // A retried request repeats its body, and the collector stores each event once.
  assert.equal(collector.events().length, 1);
  const [received] = (
    JSON.parse(collector.requests[0]!.body) as { events: unknown[] }
  ).events;
  const read = readSemanticEvent(received);
  assert.ok(read.ok);
  assert.equal(read.event.version, 2);
  assert.ok(read.event.kind === 'model');
  assert.deepEqual(read.event.observation.usage, second.observation.usage);
}

const downgraded: (SemanticEvent | SemanticEventV2)[] = [];
const older = revisionTwo([1], (event) => {
  downgraded.push(event);
  return true;
});
assert.equal(older.result, 'captured');
assert.equal(downgraded.length, 1);
const oldest = SemanticEventSchema.parse(downgraded[0]);
assert.equal(oldest.version, 1);
assert.ok(oldest.kind === 'model');
assert.equal(oldest.observation.inputTokens, 12);
assert.equal(oldest.observation.outputTokens, 5);
assert.deepEqual(older.downgrades, [[
  'billing',
  'purpose',
  'senderClaim',
  'usage.cachedInputTokens',
  'usage.reasoningTokens',
]]);
assert.deepEqual(older.losses, []);

let accepted = 0;
const none = revisionTwo([], () => {
  accepted++;
  return true;
});
assert.equal(none.result, 'unsupported-revision');
assert.deepEqual(none.losses, [['unsupported-revision', 1]]);
assert.deepEqual(none.downgrades, []);
assert.equal(accepted, 0);

// Routing to a customer Worker needs no Worker runtime of its own.
assert.equal(typeof createCustomerOperationRouter({
  registrations: [],
  executor: createOperationExecutor([]),
}).start, 'function');
const { openApproval } = await import('sempiternal-web/approval/workflow');
assert.equal(typeof openApproval, 'function');
// Only the opt-in Worker entry needs the Worker runtime, which is absent here.
const workerEntry: string = 'sempiternal-web/server/worker';
await assert.rejects(import(workerEntry), {
  code: 'ERR_MODULE_NOT_FOUND',
  message: /@temporalio\\/worker/,
});
`;

type Run = (command: string, arguments_: string[], directory: string) => string;

/**
 * Install `web`, a tarball or a registry version, into a consumer without the Worker runtime,
 * native server or provider, then type-check and run the baseline source and, for the candidate,
 * the revision 2 source.
 */
export function verifySemanticConsumer(options: {
  directory: string;
  web: string;
  sources: 'baseline' | 'candidate';
  catalog: Record<string, string>;
  run: Run;
}) {
  const { directory, web, run } = options;
  const root = fileURLToPath(new URL('../', import.meta.url));
  const fromRegistry = !web.startsWith('file:');
  const candidate = options.sources === 'candidate';
  const { dependencies } = JSON.parse(
    readFileSync(join(root, 'packages/web/package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> };
  mkdirSync(directory);
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      packageManager: `pnpm@${toolchain.pnpm}`,
      dependencies: {
        'sempiternal-web': web,
        // The shared schema and reader, as a receiver installs them.
        ...(candidate
          ? {
              '@lostgradient/backchannel':
                dependencies['@lostgradient/backchannel'],
            }
          : {}),
      },
      devDependencies: {
        typescript: toolchain.typescript,
        '@types/node': options.catalog['@types/node'],
        // Workflow imports need their own SDK, never the Worker runtime.
        '@temporalio/workflow': options.catalog['@temporalio/workflow'],
      },
    }),
  );
  // A release is checked minutes after it publishes, inside pnpm's default minimum age.
  writeFileSync(
    join(directory, 'pnpm-workspace.yaml'),
    `minimumReleaseAgeExclude:\n${releasePackages.map((name) => `  - ${name}\n`).join('')}`,
  );
  const sources = ['baseline.ts'];
  writeFileSync(join(directory, 'baseline.ts'), baselineSource);
  if (candidate) {
    sources.push('smoke.ts');
    writeFileSync(join(directory, 'smoke.ts'), candidateSource);
    copyFileSync(
      join(root, 'fixtures/temporal/semantic-model-collector.ts'),
      join(directory, 'semantic-model-collector.ts'),
    );
  }
  run(
    'pnpm',
    [
      'install',
      '--no-optional',
      '--ignore-scripts',
      ...(fromRegistry ? [`--registry=${registry}`] : []),
    ],
    directory,
  );
  if (fromRegistry) {
    const installed = JSON.parse(
      readFileSync(
        join(directory, 'node_modules/sempiternal-web/package.json'),
        'utf8',
      ),
    ) as { version: string };
    assert.equal(installed.version, web);
    console.log(`Installed sempiternal-web@${web} from ${registry}`);
  }
  run(
    process.execPath,
    [
      // Run directly: `pnpm exec` would first reinstall with build scripts enabled.
      'node_modules/typescript/bin/tsc',
      '--ignoreConfig',
      '--strict',
      '--skipLibCheck',
      '--noEmit',
      '--allowImportingTsExtensions',
      '--module',
      'NodeNext',
      '--types',
      'node',
      ...sources,
    ],
    directory,
  );
  for (const source of sources) run('node', [source], directory);
}

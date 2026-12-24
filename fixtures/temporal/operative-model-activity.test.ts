/**
 * Runs the Operative example beside the native plan example in a clean npm consumer. The issuer
 * and the provider are simulated.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { inspect, promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import type { SemanticEventV2 } from '@lostgradient/backchannel/semantic-events-v2';
import type { WorkflowHandle } from '@temporalio/client';
import { defaultPayloadConverter } from '@temporalio/common';
import type { LogEntry } from '@temporalio/worker';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };

type Reference = {
  connectionId: string;
  revision: number;
  selectionId: string;
};
type CallStatus = { status: 'running' | 'paused'; reason?: string };
type SubscriptionWorkflow = (
  reference: Reference,
  operationId: string,
  fixtureInput: 'hello',
) => Promise<string>;
type ExampleHost = Awaited<
  ReturnType<
    typeof import('@lostgradient/chatgpt-sign-in/testing').createExampleHost
  >
>;

type SubscriptionConnection = {
  account: {
    begin(): Promise<{
      authorizationUrl: string;
      completion: Promise<{ status: string }>;
    }>;
  };
  bridge: { settled(): Promise<void> };
  admission: {
    dispatch<Handle, Result>(
      connection: unknown,
      request: unknown,
      run: (handle: Handle) => Promise<Result>,
    ): Promise<unknown>;
  };
  select(): Promise<Reference>;
  suspend(suspended: boolean): void;
  revise(): void;
};

type CreateActivities = (options: {
  temporalConnectionId: string;
  connections: ReadonlyMap<string, SubscriptionConnection>;
  acceptObservation(event: SemanticEventV2): boolean;
}) => Record<string, (...args: never[]) => Promise<string>>;

/** The consumer's own copies, so that one install serves the Worker, client and examples. */
type Harness = {
  client: typeof import('@temporalio/client');
  worker: typeof import('@temporalio/worker');
  server: typeof import('sempiternal-web/testing/server');
  signIn: typeof import('@lostgradient/chatgpt-sign-in/testing');
  native: {
    createSelectionLedger(): object;
    createSubscriptionConnection(options: {
      ledger: object;
      connectionId: string;
      baseURL: string;
      model: string;
      signIn: Record<string, unknown>;
    }): SubscriptionConnection;
    createSubscriptionActivities: CreateActivities;
  };
  operative: { createOperativeSubscriptionActivities: CreateActivities };
};

type Behavior =
  'complete' | 'forbidden' | 'server-error' | 'refusal' | 'tool-call' | 'hold';

const namespace = 'operative-subscription';
const connectionId = 'chatgpt-plan';
const model = 'fixture-model';
const activityName = 'invokeSubscriptionModel';
const repository = new URL('../../', import.meta.url);
const published = {
  'sempiternal-web': '0.2.5',
  '@lostgradient/operative': '0.20.0',
  '@lostgradient/operative-openai': '0.20.0',
  '@lostgradient/model-connections': '0.1.0',
  '@lostgradient/chatgpt-sign-in': '0.1.0',
  '@temporalio/activity': toolchain.temporalSdk,
  '@temporalio/client': toolchain.temporalSdk,
  '@temporalio/worker': toolchain.temporalSdk,
  '@temporalio/workflow': toolchain.temporalSdk,
};
const run = promisify(execFile);

async function readJson(path: string | URL) {
  return JSON.parse(await readFile(path, 'utf8'));
}

function decodeHistory(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeHistory);
  if (!value || typeof value !== 'object') return value;
  if ('metadata' in value && 'data' in value) {
    return defaultPayloadConverter.fromPayload(
      value as Parameters<typeof defaultPayloadConverter.fromPayload>[0],
    );
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, decodeHistory(field)]),
  );
}

/** Install the published packages and the two examples outside the repository. */
async function installConsumer(directory: string) {
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
  );
  const types = await readJson(
    new URL('node_modules/@types/node/package.json', import.meta.url),
  );
  const packages = Object.entries({
    ...published,
    typescript: toolchain.typescript,
    '@types/node': types.version as string,
  }).map(([name, version]) => `${name}@${version}`);
  // pnpm's settings for this repository must not reach npm.
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('npm_')),
  );
  await run(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--save-exact',
      ...packages,
    ],
    { cwd: directory, env: environment },
  );
  for (const [folder, files] of [
    [
      'native-model-activity',
      ['subscription.ts', 'subscription-workflow.ts', 'subscription-run.ts'],
    ],
    ['operative-model-activity', ['activities.ts', 'run.ts']],
  ] as const) {
    await mkdir(join(directory, folder));
    for (const file of files)
      await cp(
        new URL(`documentation/examples/${folder}/${file}`, repository),
        join(directory, folder, file),
      );
  }
  await writeFile(
    join(directory, 'harness.ts'),
    [
      "export { default as client } from '@temporalio/client';",
      "export { default as worker } from '@temporalio/worker';",
      "export * as server from 'sempiternal-web/testing/server';",
      "export * as signIn from '@lostgradient/chatgpt-sign-in/testing';",
      "export * as native from './native-model-activity/subscription.ts';",
      "export * as operative from './operative-model-activity/activities.ts';",
    ].join('\n'),
  );
}

async function startProvider(output: string) {
  const received: string[] = [];
  const held: ServerResponse[] = [];
  const issued = new Set<string>();
  let behavior: Behavior = 'complete';
  let metered = 0;
  let responses = 0;
  let outputs = 0;
  const events = (response: ServerResponse, ...list: { type: string }[]) =>
    response
      .writeHead(200, { 'content-type': 'text/event-stream' })
      .end(
        list
          .map(
            (event) =>
              `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          )
          .join(''),
      );
  const answer = (response: ServerResponse, item: object) => {
    const id = `resp_${++responses}`;
    // Counted so that the leak scan can show the output really was sent.
    outputs++;
    return events(
      response,
      // Operative builds its result from finished items, not from text deltas.
      {
        type: 'response.output_item.done',
        output_index: 0,
        item,
      } as { type: string },
      {
        type: 'response.completed',
        response: { id, status: 'completed' },
      } as { type: string },
    );
  };
  const message = (content: object) => ({
    type: 'message',
    id: 'msg_1',
    role: 'assistant',
    status: 'completed',
    content: [content],
  });
  const complete = (response: ServerResponse) =>
    answer(
      response,
      message({ type: 'output_text', text: output, annotations: [] }),
    );
  const server = createServer((request, response) => {
    request.resume();
    const token = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (request.url !== '/v1/responses' || !issued.has(token)) {
      // Anything but a plan request with an issued token would be billed to a key.
      metered++;
      response.writeHead(401).end();
      return;
    }
    received.push(token);
    switch (behavior) {
      case 'complete':
        return complete(response);
      case 'forbidden':
      case 'server-error':
        return response
          .writeHead(behavior === 'forbidden' ? 403 : 500, {
            'content-type': 'application/json',
          })
          .end(JSON.stringify({ error: { message: output } }));
      case 'refusal':
        outputs++;
        return answer(
          response,
          message({ type: 'refusal', refusal: `${output} refused` }),
        );
      case 'tool-call':
        return answer(response, {
          type: 'function_call',
          id: 'fc_1',
          call_id: 'call_1',
          name: 'absent',
          arguments: '{}',
        });
      case 'hold':
        held.push(response);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    issued,
    received,
    get metered() {
      return metered;
    },
    get outputs() {
      return outputs;
    },
    script(next: Behavior) {
      behavior = next;
      received.length = 0;
    },
    async close() {
      for (const response of held.splice(0)) response.destroy();
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}

async function until(condition: () => boolean | Promise<boolean>) {
  while (!(await condition())) await delay(20);
}

test('keeps Operative, Bureau and Weft out of the packages', async () => {
  const packages = new URL('packages/', repository);
  const names = await readdir(packages);
  assert.ok(names.length > 0);
  for (const name of names) {
    const manifest = await readJson(new URL(`${name}/package.json`, packages));
    const dependencies = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    });
    assert.deepEqual(
      dependencies.filter((entry) => /operative|bureau|weft/i.test(entry)),
      [],
      name,
    );
  }
});

test(
  'runs an Operative Activity on the native plan connection',
  { timeout: 300_000 },
  async (suite) => {
    assert.equal(
      process.versions.node,
      (await readFile(new URL('.node-version', repository), 'utf8')).trim(),
    );
    // The real path, because the Workflow bundler cannot follow macOS's linked temp folder.
    const consumer = await realpath(
      await mkdtemp(join(tmpdir(), 'operative-model-activity-')),
    );
    suite.after(() => rm(consumer, { recursive: true, force: true }));
    await installConsumer(consumer);

    const output = `model-output-${randomUUID()}`;
    const provider = await startProvider(output);
    suite.after(() => provider.close());
    // A key and an endpoint in the environment must never be picked up.
    const inherited = {
      OPENAI_API_KEY: process.env['OPENAI_API_KEY'],
      OPENAI_BASE_URL: process.env['OPENAI_BASE_URL'],
    };
    process.env['OPENAI_API_KEY'] = `metered-key-${randomUUID()}`;
    process.env['OPENAI_BASE_URL'] = `${provider.origin}/metered`;
    suite.after(() => {
      for (const [name, value] of Object.entries(inherited))
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    });

    await suite.test('installs only from the public registry', async () => {
      const manifest = await readJson(join(consumer, 'package.json'));
      for (const [name, version] of Object.entries(published))
        assert.equal(manifest.dependencies[name], version);
      for (const range of Object.values<string>(manifest.dependencies))
        assert.doesNotMatch(range, /^(file|link|workspace):/);
      const lock = await readJson(join(consumer, 'package-lock.json'));
      const installed = Object.entries<{ resolved?: string; link?: boolean }>(
        lock.packages,
      ).filter(([path]) => path !== '');
      assert.ok(installed.length > 0);
      for (const [path, entry] of installed) {
        assert.ok(!entry.link, path);
        if (entry.resolved)
          assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//);
      }
    });

    await suite.test('imports neither Bureau nor Weft', async () => {
      for (const file of ['activities.ts', 'run.ts']) {
        const source = await readFile(
          join(consumer, 'operative-model-activity', file),
          'utf8',
        );
        assert.doesNotMatch(source, /from '[^']*(bureau|weft)[^']*'/);
      }
    });

    await suite.test('type-checks in the consumer', async () => {
      await writeFile(
        join(consumer, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2024',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            lib: ['ES2024', 'DOM', 'DOM.Iterable'],
            types: ['node'],
            strict: true,
            noUncheckedIndexedAccess: true,
            verbatimModuleSyntax: true,
            isolatedModules: true,
            allowImportingTsExtensions: true,
            skipLibCheck: true,
            noEmit: true,
          },
          files: [
            'native-model-activity/subscription.ts',
            'native-model-activity/subscription-workflow.ts',
            'native-model-activity/subscription-run.ts',
            'operative-model-activity/activities.ts',
            'operative-model-activity/run.ts',
          ],
        }),
      );
      await run(
        process.execPath,
        ['node_modules/typescript/bin/tsc', '-p', '.'],
        { cwd: consumer },
      ).catch((error: { stdout?: string }) => assert.fail(error.stdout));
    });

    await suite.test('runs both examples with Node', async (t) => {
      for (const file of [
        'native-model-activity/subscription-run.ts',
        'operative-model-activity/run.ts',
      ]) {
        const { stdout } = await run(process.execPath, [file], {
          cwd: consumer,
        });
        const result = JSON.parse(stdout.trim().split('\n').at(-1)!);
        assert.equal(result.planRequests, 1, file);
        assert.equal(result.meteredRequests, 0, file);
        t.diagnostic(`SIMULATED ${file}: ${JSON.stringify(result)}`);
      }
    });

    const harness = (await import(
      pathToFileURL(join(consumer, 'harness.ts')).href
    )) as Harness;
    const { Client, Connection } = harness.client;
    const { bundleWorkflowCode, DefaultLogger, NativeConnection, Runtime } =
      harness.worker;
    const logs: LogEntry[] = [];
    Runtime.install({
      logger: new DefaultLogger('INFO', (entry) => logs.push(entry)),
    });

    /** Every token the issuers answered the Worker with, as it crossed the wire. */
    const delivered = new Set<string>();
    const connections = new Map<string, SubscriptionConnection>();
    const events: SemanticEventV2[] = [];
    /** Everything Temporal stored or answered, and every event. */
    const surfaces: unknown[] = [];
    let receiver: 'accepts' | 'refuses' | 'throws' = 'accepts';

    /** A fresh issuer and connection, signed in and selected, so that no case leaks into another. */
    async function fresh(behavior: Behavior = 'complete') {
      const host: ExampleHost = await harness.signIn.createExampleHost();
      const connection = harness.native.createSubscriptionConnection({
        ledger: harness.native.createSelectionLedger(),
        connectionId,
        baseURL: `${provider.origin}/v1`,
        model,
        signIn: {
          store: host.store,
          async fetch(input: string, init?: RequestInit) {
            const response = await host.issuer.fetch(input, init);
            if (input.endsWith('/token') && response.ok) {
              const body = (await response.clone().json()) as Record<
                string,
                unknown
              >;
              for (const field of ['access_token', 'refresh_token', 'id_token'])
                if (typeof body[field] === 'string') delivered.add(body[field]);
              if (typeof body['access_token'] === 'string')
                provider.issued.add(body['access_token']);
            }
            return response;
          },
          listen: host.listen,
          now: () => host.clock.time,
          wait: () => Promise.resolve(),
        },
      });
      connections.set(connectionId, connection);
      const begun = await connection.account.begin();
      host.listeners.at(-1)!.deliver(host.redirect(begun.authorizationUrl, {}));
      assert.equal((await begun.completion).status, 'completed');
      await connection.bridge.settled();
      const reference = await connection.select();
      provider.script(behavior);
      events.length = 0;
      receiver = 'accepts';
      return { host, connection, reference };
    }

    await using server = await harness.server.startTemporalServer([namespace], {
      port: 0,
    });
    const connection = await Connection.connect({ address: server.address });
    suite.after(() => connection.close());
    const workerConnection = await NativeConnection.connect({
      address: server.address,
    });
    suite.after(() => workerConnection.close());
    const workflowBundle = await bundleWorkflowCode({
      // Both paths run the native example's Workflow, unmodified.
      workflowsPath: join(
        consumer,
        'native-model-activity/subscription-workflow.ts',
      ),
    });
    const client = new Client({ connection, namespace });

    const history = async (handle: WorkflowHandle) => {
      const fetched = await handle.fetchHistory();
      surfaces.push(decodeHistory(fetched.events));
      return fetched.events ?? [];
    };
    const activityFailures = async (handle: WorkflowHandle) =>
      (await history(handle)).flatMap((event) => {
        const failure = event.activityTaskFailedEventAttributes?.failure;
        if (!failure) return [];
        assert.ok(!failure.cause);
        const info = failure.applicationFailureInfo;
        assert.equal(info?.nonRetryable, true);
        return [
          {
            type: info.type,
            reason: defaultPayloadConverter.fromPayload(
              info.details!.payloads![0]!,
            ),
          },
        ];
      });
    const status = async (handle: WorkflowHandle) => {
      const answer = await handle.query<CallStatus>('subscriptionCallStatus');
      surfaces.push(answer);
      return answer;
    };
    const paused = async (
      handle: WorkflowHandle,
      type: string,
      reason: string,
    ) => {
      await until(async () => {
        assert.equal((await handle.describe()).status.name, 'RUNNING');
        return (await status(handle)).status === 'paused';
      });
      assert.deepEqual(await status(handle), { status: 'paused', reason });
      assert.deepEqual(await activityFailures(handle), [{ type, reason }]);
    };
    const failed = async (
      handle: WorkflowHandle,
      type: string,
      reason: string,
    ) => {
      await assert.rejects(handle.result(), (error) => {
        surfaces.push(error);
        return true;
      });
      assert.deepEqual(await activityFailures(handle), [{ type, reason }]);
    };
    const phases = () =>
      events.map((event) => {
        assert.equal(event.kind, 'model');
        return [event.phase, event.observation.outcome];
      });
    const dispatched = (outcome: 'succeeded' | 'failed') => {
      assert.deepEqual(phases(), [
        ['provisional', 'started'],
        ['committed', outcome],
      ]);
      assert.equal(
        new Set(events.map(({ observationId }) => observationId)).size,
        1,
      );
    };
    const assertNothingSent = () => {
      assert.equal(provider.received.length, 0);
      assert.equal(events.length, 0);
    };

    const provenance = new Map<string, unknown>();
    for (const [path, createActivities, returned] of [
      ['native', harness.native.createSubscriptionActivities, /^resp_\d+$/],
      [
        'operative',
        harness.operative.createOperativeSubscriptionActivities,
        /^run-/,
      ],
    ] as const) {
      const activities = createActivities({
        temporalConnectionId: 'local-demo',
        connections,
        acceptObservation(event) {
          events.push(event);
          surfaces.push(event);
          if (receiver === 'throws') throw new Error('The collector is down.');
          return receiver === 'accepts';
        },
      });
      assert.deepEqual(Object.keys(activities), [activityName]);
      const taskQueue = `subscription-${path}`;
      const worker = await harness.worker.Worker.create({
        connection: workerConnection,
        namespace,
        taskQueue,
        activities,
        workflowBundle,
      });
      const start = (reference: Reference) =>
        client.workflow.start<SubscriptionWorkflow>(
          'subscriptionModelWorkflow',
          {
            workflowId: `${path}-${randomUUID()}`,
            taskQueue,
            workflowExecutionTimeout: '90 seconds',
            args: [reference, 'operation-one', 'hello'],
          },
        );

      await worker.runUntil(async () => {
        await suite.test(`${path}: completes on the plan`, async () => {
          const { host, reference } = await fresh();
          const handle = await start(reference);
          assert.match(await handle.result(), returned);
          await history(handle);
          assert.deepEqual(provider.received, [host.issuer.issuedTokens[0]]);
          assert.equal(provider.metered, 0);
          dispatched('succeeded');
          for (const event of events) {
            assert.deepEqual(
              {
                workflowId: event.identity.execution?.reference.workflowId,
                runId: event.identity.execution?.reference.runId,
              },
              {
                workflowId: handle.workflowId,
                runId: handle.firstExecutionRunId,
              },
            );
          }
          const committed = events[1]!;
          assert.equal(committed.kind, 'model');
          const {
            provider: vendor,
            model: used,
            billing,
            purpose,
            connection: billed,
            senderClaim,
          } = committed.observation;
          const record = {
            provider: vendor,
            model: used,
            billing,
            purpose,
            connection: billed,
            senderClaim,
          };
          for (const value of Object.values(record)) assert.ok(value);
          provenance.set(path, record);
        });

        await suite.test(`${path}: pauses on an expired sign-in`, async () => {
          const { host, reference } = await fresh();
          host.clock.time += 3_600_000;
          host.issuer.state.onToken = () =>
            Response.json({ error: 'invalid_grant' }, { status: 400 });
          const handle = await start(reference);
          await paused(handle, 'ModelReauthorizationRequired', 'reauthorize');
          assertNothingSent();
          await handle.terminate();
        });

        await suite.test(
          `${path}: pauses on a suspended permission and resumes`,
          async () => {
            const { connection: account, reference } = await fresh();
            account.suspend(true);
            const handle = await start(reference);
            await paused(
              handle,
              'ModelPermissionSuspended',
              'restricted-by-installation',
            );
            assertNothingSent();
            account.suspend(false);
            await handle.executeUpdate('resumeModelCall', {
              args: [await account.select()],
            });
            assert.match(await handle.result(), returned);
            assert.equal(provider.received.length, 1);
            dispatched('succeeded');
            await history(handle);
          },
        );

        for (const answer of ['refuses', 'throws'] as const) {
          await suite.test(
            `${path}: completes once when the collector ${answer}`,
            async () => {
              const { reference } = await fresh();
              receiver = answer;
              const handle = await start(reference);
              assert.match(await handle.result(), returned);
              assert.equal(provider.received.length, 1);
              assert.equal(events.length, 2);
              await history(handle);
            },
          );
        }

        if (path !== 'operative') return;

        await suite.test('operative: sends a failed call once', async () => {
          const { reference } = await fresh('server-error');
          await failed(
            await start(reference),
            'ModelRequestFailed',
            'transient',
          );
          assert.equal(provider.received.length, 1);
          dispatched('failed');
        });

        await suite.test(
          'operative: spends the selection when canceled in flight',
          async () => {
            const { reference } = await fresh('hold');
            const handle = await start(reference);
            await until(() => provider.received.length === 1);
            await handle.cancel();
            await assert.rejects(handle.result(), (error) => {
              surfaces.push(error);
              return true;
            });
            assert.equal((await handle.describe()).status.name, 'CANCELLED');
            assert.ok(
              (await history(handle)).some(
                (event) => event.activityTaskCanceledEventAttributes,
              ),
            );
            assert.deepEqual(phases(), [['provisional', 'started']]);
            provider.script('complete');
            events.length = 0;
            await failed(
              await start(reference),
              'ModelAdmissionRefused',
              'selection-blocked',
            );
            assertNothingSent();
          },
        );

        // Operative admits a call, then admits it again just before it sends.
        const changeBetweenAdmissions = (
          account: SubscriptionConnection,
          change: () => void,
        ) => {
          const { dispatch } = account.admission;
          account.admission.dispatch = (connection, request, send) =>
            dispatch(connection, request, (handle: unknown) => {
              change();
              return send(handle as never);
            });
          return () => {
            account.admission.dispatch = dispatch;
          };
        };

        await suite.test(
          'operative: pauses on a permission suspended between admissions',
          async () => {
            const { connection: account, reference } = await fresh();
            const restore = changeBetweenAdmissions(account, () =>
              account.suspend(true),
            );
            const handle = await start(reference);
            await paused(
              handle,
              'ModelPermissionSuspended',
              'restricted-by-installation',
            );
            assertNothingSent();
            restore();
            account.suspend(false);
            await handle.executeUpdate('resumeModelCall', {
              args: [await account.select()],
            });
            assert.match(await handle.result(), returned);
            assert.equal(provider.received.length, 1);
            dispatched('succeeded');
            await history(handle);
          },
        );

        await suite.test(
          'operative: fails a connection changed between admissions',
          async () => {
            const { connection: account, reference } = await fresh();
            changeBetweenAdmissions(account, () => account.revise());
            await failed(
              await start(reference),
              'ModelConnectionStale',
              'stale-revision',
            );
            assertNothingSent();
          },
        );

        await suite.test('operative: takes one step', async () => {
          const { reference } = await fresh('tool-call');
          const handle = await start(reference);
          assert.match(await handle.result(), returned);
          assert.equal(provider.received.length, 1);
          await history(handle);
        });

        await suite.test('operative: pauses on HTTP 403', async () => {
          const { reference } = await fresh('forbidden');
          const handle = await start(reference);
          await paused(handle, 'ModelReauthorizationRequired', 'reauthorize');
          assert.equal(provider.received.length, 1);
          dispatched('failed');
          await handle.terminate();
        });

        await suite.test('operative: drops a refusal’s text', async () => {
          const { reference } = await fresh('refusal');
          await failed(
            await start(reference),
            'ModelRequestFailed',
            'transient',
          );
          assert.equal(provider.received.length, 1);
          dispatched('failed');
        });
      });
    }

    await suite.test('records the same billing on both paths', () => {
      assert.ok(provenance.has('native') && provenance.has('operative'));
      assert.deepEqual(provenance.get('operative'), provenance.get('native'));
    });

    await suite.test('keeps tokens and output off every surface', () => {
      // Each value was really in play, or the search below would prove nothing.
      assert.ok(delivered.size > 0 && provider.issued.size > 0);
      assert.ok(provider.outputs > 0);
      assert.equal(provider.metered, 0);
      const searched = inspect([surfaces, logs], {
        depth: null,
        maxArrayLength: null,
        maxStringLength: null,
      });
      assert.ok(searched.includes('operation-one'));
      assert.ok(searched.includes(connectionId));
      for (const secret of [...delivered, output])
        assert.ok(!searched.includes(secret), 'a token or the output leaked');
    });
  },
);

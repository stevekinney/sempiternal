import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  cp,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { inspect, promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { SemanticEventV2 } from '@lostgradient/backchannel/semantic-events-v2';
import { createExampleHost } from '@lostgradient/chatgpt-sign-in/testing';
import {
  Client,
  Connection,
  WorkflowFailedError,
  WorkflowUpdateFailedError,
  type WorkflowHandle,
} from '@temporalio/client';
import {
  ActivityFailure,
  ApplicationFailure,
  CancelledFailure,
  defaultPayloadConverter,
} from '@temporalio/common';
import { MockActivityEnvironment } from '@temporalio/testing';
import {
  bundleWorkflowCode,
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
  type LogEntry,
} from '@temporalio/worker';
import { startTemporalServer } from 'sempiternal-web/testing/server';
import { toolkitExecutable } from '../../tooling/temporal-server.ts';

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

type ExampleHost = Awaited<ReturnType<typeof createExampleHost>>;

type SubscriptionConnection = {
  account: {
    begin(): Promise<{
      authorizationUrl: string;
      completion: Promise<{ status: string; reason?: string }>;
    }>;
    accessToken(): Promise<string>;
    active(): Promise<{ state: string; reason?: string; pending: boolean }>;
    signOut(): Promise<unknown>;
    settleRevocations(): Promise<unknown>;
  };
  bridge: { settled(): Promise<void> };
  select(): Promise<Reference>;
  suspend(suspended: boolean): void;
  revise(): void;
};

type StagedSubscription = {
  createSelectionLedger(): object;
  createSubscriptionConnection(options: {
    ledger: object;
    connectionId: string;
    baseURL: string;
    model: string;
    signIn: Record<string, unknown>;
  }): SubscriptionConnection;
  createSubscriptionActivities(options: {
    temporalConnectionId: string;
    connections: ReadonlyMap<string, SubscriptionConnection>;
    acceptObservation(event: SemanticEventV2): boolean;
  }): Record<string, (...args: never[]) => Promise<string>>;
};

type StagedDirect = {
  createModelActivities(options: {
    accounts: ReadonlyMap<string, { endpoint: string; secretRef: string }>;
    resolveKey(): string;
  }): {
    invokeModel(
      accountRef: string,
      operationId: string,
      fixtureInput: 'hello',
    ): Promise<string>;
  };
};

type Behavior =
  | 'complete'
  | 'quota-status'
  | 'quota-stream'
  | 'throttled'
  | 'unauthorized'
  | 'forbidden'
  | 'server-error'
  | 'unavailable-stream'
  | 'error-event'
  | 'quota-error-event'
  | 'oversized'
  | 'unusable-id'
  | 'incomplete'
  | 'quota-incomplete'
  | 'lose-response'
  | 'malformed'
  | 'hold';

const namespace = 'native-subscription';
const taskQueue = 'native-subscription';
const connectionId = 'chatgpt-plan';
const model = 'fixture-model';
const quotaCode = 'subscription_sharing_usage_limit_exceeded';
/** The example issuer's access tokens live an hour. */
const tokenLifetime = 3_600_000;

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

async function startProvider(output: string, meteredKey: string) {
  const received: { authorization: string; body: unknown }[] = [];
  const held: ServerResponse[] = [];
  let behavior: Behavior = 'complete';
  let metered = 0;
  let responses = 0;
  let requests = 0;
  let outputs = 0;
  const events = (response: ServerResponse, ...list: object[]) =>
    response
      .writeHead(200, { 'content-type': 'text/event-stream' })
      .end(list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  const complete = (response: ServerResponse) => {
    // Counted so that the leak scan can show the output really was sent.
    outputs++;
    return events(
      response,
      { type: 'response.output_text.delta', delta: output },
      {
        type: 'response.completed',
        response: { id: `resp_${++responses}`, output_text: output },
      },
    );
  };
  const refuse = (response: ServerResponse, status: number, code?: string) =>
    response
      .writeHead(status, { 'content-type': 'application/json' })
      .end(JSON.stringify({ error: { code, message: output } }));
  const failed = (response: ServerResponse, code: string) =>
    events(response, {
      type: 'response.failed',
      response: { id: 'resp_failed', error: { code, message: output } },
    });
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (request.url === '/metered') {
      metered++;
      response
        .writeHead(
          request.headers.authorization === `Bearer ${meteredKey}` ? 200 : 401,
          {
            'x-fixture-receipt': `receipt_${randomUUID().replaceAll('-', '')}`,
          },
        )
        .end(output);
      return;
    }
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/v1/responses');
    requests++;
    received.push({
      authorization: request.headers.authorization ?? '',
      body: JSON.parse(Buffer.concat(chunks).toString()),
    });
    switch (behavior) {
      case 'complete':
        return complete(response);
      case 'quota-status':
        return refuse(response, 429, quotaCode);
      case 'quota-stream':
        return failed(response, quotaCode);
      case 'throttled':
        return refuse(response, 429, 'rate_limit_exceeded');
      case 'unauthorized':
        return refuse(response, 401);
      case 'forbidden':
        return refuse(response, 403);
      case 'server-error':
        return refuse(response, 500);
      case 'unavailable-stream':
        return failed(response, 'subscription_sharing_usage_unavailable');
      case 'error-event':
        return events(response, {
          type: 'error',
          code: 'server_error',
          message: output,
        });
      case 'quota-error-event':
        return events(response, {
          type: 'error',
          code: quotaCode,
          message: output,
        });
      case 'oversized':
        // Completes, but only after more than the example is willing to read.
        return events(
          response,
          { type: 'response.output_text.delta', delta: 'x'.repeat(1_100_000) },
          { type: 'response.completed', response: { id: 'resp_oversized' } },
        );
      case 'unusable-id':
        return events(response, {
          type: 'response.completed',
          response: { id: output },
        });
      case 'incomplete':
        return events(response, {
          type: 'response.incomplete',
          response: { id: 'resp_incomplete' },
        });
      case 'quota-incomplete':
        return events(response, {
          type: 'response.incomplete',
          response: {
            id: 'resp_incomplete',
            error: { code: quotaCode, message: output },
          },
        });
      case 'lose-response':
        return response.destroy();
      case 'malformed':
        return response
          .writeHead(200, { 'content-type': 'text/event-stream' })
          .end(`data: {${output}\n\n`);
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
    baseURL: `${origin}/v1`,
    meteredEndpoint: `${origin}/metered`,
    received,
    get metered() {
      return metered;
    },
    /** Over the whole suite, unlike `received`. */
    get totals() {
      return { planRequests: requests, completedWithOutput: outputs };
    },
    script(next: Behavior) {
      behavior = next;
      received.length = 0;
    },
    release() {
      behavior = 'complete';
      for (const response of held.splice(0)) complete(response);
    },
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}

async function until(condition: () => boolean | Promise<boolean>) {
  while (!(await condition())) await delay(20);
}

test(
  'runs a native model Activity on a simulated ChatGPT plan',
  { timeout: 300_000 },
  async (suite) => {
    const logs: LogEntry[] = [];
    Runtime.install({
      logger: new DefaultLogger('INFO', (entry) => logs.push(entry)),
    });
    const meteredKey = `metered-key-${randomUUID()}`;
    const output = `model-output-${randomUUID()}`;

    // The real path, because the Workflow bundler cannot follow macOS's linked temp folder.
    const staged = await realpath(
      await mkdtemp(join(tmpdir(), 'native-subscription-example-')),
    );
    suite.after(() => rm(staged, { recursive: true, force: true }));
    await cp(
      new URL(
        '../../documentation/examples/native-model-activity/',
        import.meta.url,
      ),
      staged,
      { recursive: true },
    );
    await writeFile(
      join(staged, 'package.json'),
      JSON.stringify({ type: 'module' }),
    );
    await symlink(
      fileURLToPath(new URL('./node_modules', import.meta.url)),
      join(staged, 'node_modules'),
      'dir',
    );
    const load = (file: string) =>
      import(pathToFileURL(join(staged, file)).href);
    const {
      createSelectionLedger,
      createSubscriptionConnection,
      createSubscriptionActivities,
    } = (await load('subscription.ts')) as StagedSubscription;
    const { createModelActivities } = (await load(
      'activities.ts',
    )) as StagedDirect;

    const provider = await startProvider(output, meteredKey);
    suite.after(() => provider.close());

    /** Every token the issuers answered the Worker with, as it crossed the wire. */
    const delivered = new Set<string>();
    const hosts: ExampleHost[] = [];
    const authorizationUrls: string[] = [];
    const connections = new Map<string, SubscriptionConnection>();
    const events: SemanticEventV2[] = [];
    const surfaces: unknown[] = [];
    /** What Temporal stored or answered, and every event. */
    const payloads: unknown[] = [];

    let meteredResolutions = 0;
    const direct = createModelActivities({
      accounts: new Map([
        [
          'account-metered',
          { endpoint: provider.meteredEndpoint, secretRef: 'metered-key' },
        ],
      ]),
      resolveKey: () => {
        meteredResolutions++;
        return meteredKey;
      },
    });
    const activities = createSubscriptionActivities({
      temporalConnectionId: 'local-demo',
      connections,
      acceptObservation(event) {
        events.push(event);
        payloads.push(event);
        return true;
      },
    });

    async function signIn(subject?: string, id = connectionId) {
      const host = hosts.at(-1)!;
      const { account, bridge } = connections.get(id)!;
      const begun = await account.begin();
      authorizationUrls.push(begun.authorizationUrl);
      host.listeners
        .at(-1)!
        .deliver(
          host.redirect(begun.authorizationUrl, subject ? { subject } : {}),
        );
      const outcome = await begun.completion;
      await bridge.settled();
      return outcome;
    }

    /** A fresh issuer and connection, signed in and selected, so that no case leaks into another. */
    async function fresh(behavior: Behavior = 'complete') {
      const ledger = createSelectionLedger();
      const signedIn = await connect(connectionId, ledger);
      provider.script(behavior);
      events.length = 0;
      return { ...signedIn, ledger };
    }

    /** Another connection for the same Worker, signed in at an issuer of its own. */
    async function connect(id: string, ledger: object) {
      const host = await createExampleHost();
      hosts.push(host);
      const connection = createSubscriptionConnection({
        ledger,
        connectionId: id,
        baseURL: provider.baseURL,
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
            }
            return response;
          },
          listen: host.listen,
          now: () => host.clock.time,
          wait: () => Promise.resolve(),
        },
      });
      connections.set(id, connection);
      assert.deepEqual(await signIn(undefined, id), { status: 'completed' });
      const reference = await connection.select();
      return { host, connection, reference, issuer: host.issuer };
    }

    const sentTokens = () =>
      provider.received.map(({ authorization }) =>
        authorization.replace(/^Bearer /, ''),
      );
    const refreshes = (host: ExampleHost) =>
      host.issuer.requests.filter(
        ({ form }) => form.get('grant_type') === 'refresh_token',
      );
    const expire = (host: ExampleHost) => {
      host.clock.time += tokenLifetime;
    };
    /** Hold the next renewal at the issuer until the case releases it. */
    function holdRenewal(host: ExampleHost) {
      const gate = Promise.withResolvers<undefined>();
      host.issuer.state.onToken = (form) =>
        form.get('grant_type') === 'refresh_token' ? gate.promise : undefined;
      return () => gate.resolve(undefined);
    }

    await using server = await startTemporalServer([namespace], {
      port: 0,
      serverExecutable: await toolkitExecutable(),
    });
    const connection = await Connection.connect({ address: server.address });
    suite.after(() => connection.close());
    const workerConnection = await NativeConnection.connect({
      address: server.address,
    });
    suite.after(() => workerConnection.close());
    const workflowBundle = await bundleWorkflowCode({
      workflowsPath: join(staged, 'subscription-workflow.ts'),
    });
    const worker = await Worker.create({
      connection: workerConnection,
      namespace,
      taskQueue,
      activities: { ...direct, ...activities },
      workflowBundle,
    });
    const client = new Client({ connection, namespace });

    const start = (reference: Reference, input = 'hello') =>
      client.workflow.start<SubscriptionWorkflow>('subscriptionModelWorkflow', {
        workflowId: `subscription-${randomUUID()}`,
        taskQueue,
        workflowExecutionTimeout: '90 seconds',
        args: [reference, 'operation-one', input as 'hello'],
      });
    const history = async (handle: WorkflowHandle) => {
      const fetched = await handle.fetchHistory();
      const decoded = decodeHistory(fetched.events);
      surfaces.push(decoded);
      payloads.push(decoded);
      return fetched;
    };
    const activityFailures = async (handle: WorkflowHandle) =>
      ((await history(handle)).events ?? []).flatMap((event) => {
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
      payloads.push(answer);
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
      assert.deepEqual((await activityFailures(handle)).at(-1), {
        type,
        reason,
      });
    };
    const failed = async (
      handle: WorkflowHandle,
      type: string,
      reason: string,
    ) => {
      await assert.rejects(handle.result(), (error) => {
        surfaces.push(error);
        assert.ok(error instanceof WorkflowFailedError);
        assert.ok(error.cause instanceof ActivityFailure);
        const cause = error.cause.cause;
        assert.ok(cause instanceof ApplicationFailure);
        assert.equal(cause.type, type);
        assert.equal(cause.nonRetryable, true);
        assert.equal(cause.cause, undefined);
        assert.deepEqual(cause.details, [reason]);
        return true;
      });
      await history(handle);
    };
    const succeeded = async (handle: WorkflowHandle<SubscriptionWorkflow>) => {
      assert.match(await handle.result(), /^resp_\d+$/);
      return history(handle);
    };
    const resume = async (handle: WorkflowHandle, reference: Reference) => {
      try {
        surfaces.push(
          await handle.executeUpdate('resumeModelCall', { args: [reference] }),
        );
      } catch (error) {
        surfaces.push(error);
        throw error;
      }
    };
    const resumeRefused = (
      handle: WorkflowHandle,
      reference: Reference,
      message: RegExp,
    ) =>
      assert.rejects(resume(handle, reference), (error) => {
        assert.ok(error instanceof WorkflowUpdateFailedError);
        assert.match(error.cause?.message ?? '', message);
        return true;
      });
    const phases = () =>
      events.map((event) => {
        assert.equal(event.kind, 'model');
        return [event.phase, event.observation.outcome];
      });
    const assertSameObservation = () =>
      assert.equal(
        new Set(events.map(({ observationId }) => observationId)).size,
        1,
      );
    const dispatched = (outcome: 'succeeded' | 'failed') => {
      assert.deepEqual(phases(), [
        ['provisional', 'started'],
        ['committed', outcome],
      ]);
      assertSameObservation();
    };
    const assertNothingSent = () => {
      assert.equal(provider.received.length, 0);
      assert.equal(events.length, 0);
    };

    await worker.runUntil(async () => {
      await suite.test('type-checks the staged example', async () => {
        await writeFile(
          join(staged, 'tsconfig.json'),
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
              'subscription.ts',
              'subscription-workflow.ts',
              'subscription-run.ts',
            ],
          }),
        );
        const tsc = createRequire(import.meta.url).resolve(
          'typescript/bin/tsc',
        );
        await promisify(execFile)(process.execPath, [tsc, '-p', staged]).catch(
          (error: { stdout?: string }) => assert.fail(error.stdout),
        );
      });

      await suite.test('completes a call on the plan', async (t) => {
        const { issuer, reference } = await fresh();
        const fetched = await succeeded(await start(reference));
        assert.deepEqual(sentTokens(), [issuer.issuedTokens[0]]);
        assert.deepEqual(provider.received[0]?.body, {
          model,
          input: [{ role: 'user', content: 'hello' }],
          store: false,
          stream: true,
        });
        dispatched('succeeded');
        for (const event of events) {
          assert.equal(event.kind, 'model');
          const { observation } = event;
          assert.equal(observation.billing, 'plan');
          assert.deepEqual(observation.senderClaim, { runtime: 'local' });
          assert.equal(observation.connection?.id, connectionId);
          const unknown = { source: 'unknown' };
          assert.deepEqual(observation.usage, {
            inputTokens: unknown,
            outputTokens: unknown,
            cachedInputTokens: unknown,
            reasoningTokens: unknown,
          });
        }
        const scheduled = fetched.events?.find(
          (event) => event.activityTaskScheduledEventAttributes,
        )?.activityTaskScheduledEventAttributes;
        assert.equal(scheduled?.retryPolicy?.maximumAttempts, 1);
        t.diagnostic(
          `SIMULATED plan: ${JSON.stringify({ planRequests: provider.received.length, meteredRequests: provider.metered, events })}`,
        );
      });

      await suite.test('renews once and sends the new token', async () => {
        const { host, issuer, reference } = await fresh();
        const first = issuer.issuedTokens[0];
        expire(host);
        await succeeded(await start(reference));
        assert.equal(refreshes(host).length, 1);
        assert.equal(sentTokens().length, 1);
        assert.notEqual(sentTokens()[0], first);
        assert.ok(issuer.issuedTokens.includes(sentTokens()[0]!));
      });

      await suite.test('shares one renewal between two calls', async () => {
        const { host, issuer, connection, reference } = await fresh();
        expire(host);
        const release = holdRenewal(host);
        const read = connection.account.accessToken;
        let readers = 0;
        connection.account.accessToken = () => {
          readers++;
          return read();
        };
        const handles = await Promise.all([start(reference), start(reference)]);
        await until(() => readers === 2 && refreshes(host).length > 0);
        // Everything before the shared request is in memory: it settles within this turn.
        await setImmediate();
        release();
        for (const handle of handles) await succeeded(handle);
        assert.equal(refreshes(host).length, 1);
        assert.deepEqual(issuer.retiredSends, []);
        assert.equal(sentTokens().length, 2);
        assert.equal(new Set(sentTokens()).size, 1);
      });

      await suite.test('pauses after a logout before dispatch', async () => {
        const { connection, reference } = await fresh();
        await connection.account.signOut();
        const handle = await start(reference);
        await paused(handle, 'ModelReauthorizationRequired', 'signed-out');
        assertNothingSent();
        await handle.cancel();
        await assert.rejects(handle.result(), (error) => {
          assert.ok(error instanceof WorkflowFailedError);
          return error.cause instanceof CancelledFailure;
        });
      });

      await suite.test('pauses after a logout during a renewal', async () => {
        const { host, connection, reference } = await fresh();
        expire(host);
        const release = holdRenewal(host);
        const handle = await start(reference);
        await until(() => refreshes(host).length === 1);
        const signedOut = connection.account.signOut();
        const pointer = () =>
          host.entries.get('chatgpt-account')!.value as { signedOut?: boolean };
        await until(() => pointer().signedOut === true);
        release();
        await signedOut;
        await paused(handle, 'ModelReauthorizationRequired', 'signed-out');
        assertNothingSent();
        await handle.terminate();
      });

      await suite.test('resumes after an expired login', async () => {
        const { host, issuer, connection, reference } = await fresh();
        expire(host);
        issuer.state.onToken = () =>
          Response.json({ error: 'invalid_grant' }, { status: 400 });
        const handle = await start(reference);
        await paused(handle, 'ModelReauthorizationRequired', 'reauthorize');
        assertNothingSent();
        issuer.state.onToken = undefined;
        assert.deepEqual(await signIn(), { status: 'completed' });
        await resume(handle, await connection.select());
        const fetched = await succeeded(handle);
        assert.equal(provider.received.length, 1);
        dispatched('succeeded');
        await Worker.runReplayHistory({ workflowBundle }, fetched);
      });

      await suite.test('resumes after a suspended permission', async () => {
        const { connection, reference } = await fresh();
        connection.suspend(true);
        const handle = await start(reference);
        await paused(
          handle,
          'ModelPermissionSuspended',
          'restricted-by-installation',
        );
        assertNothingSent();
        connection.suspend(false);
        await resume(handle, await connection.select());
        await succeeded(handle);
        assert.equal(provider.received.length, 1);
      });

      await suite.test('pauses when plan use is not granted', async () => {
        const { issuer, reference } = await fresh();
        issuer.state.scope = 'openid profile email offline_access';
        assert.deepEqual(await signIn(), { status: 'completed' });
        const handle = await start(reference);
        await paused(
          handle,
          'ModelReauthorizationRequired',
          'plan-not-granted',
        );
        assertNothingSent();
        await handle.terminate();
      });

      await suite.test('fails a stale revision', async () => {
        const { connection, reference } = await fresh();
        connection.revise();
        await failed(
          await start(reference),
          'ModelConnectionStale',
          'stale-revision',
        );
        assertNothingSent();
      });

      await suite.test('fails for a different signed-in account', async () => {
        const { host, connection, reference } = await fresh();
        await connection.account.signOut();
        // Forget the saved account, so that the next sign-in registers another one.
        host.entries.delete('chatgpt-account');
        assert.deepEqual(await signIn('another-person'), {
          status: 'completed',
        });
        await failed(
          await start(reference),
          'ModelAccountChanged',
          'account-changed',
        );
        assertNothingSent();
      });

      await suite.test(
        'refuses another subject under the saved client',
        async () => {
          const { issuer, connection, reference } = await fresh();
          const own = [...issuer.issuedTokens];
          assert.deepEqual(await signIn('another-person'), {
            status: 'refused',
            reason: 'issuer_invalid',
          });
          await connection.account.settleRevocations();
          const others = issuer.issuedTokens.filter(
            (token) => !own.includes(token),
          );
          assert.ok(others.length > 0);
          await succeeded(await start(reference));
          assert.deepEqual(sentTokens(), [own[0]]);
          assert.ok(!others.includes(sentTokens()[0]!));
        },
      );

      // Admission and the failure mapping both ask the account, so a case can
      // script what each read answers. `undefined` passes the read through.
      const scriptAccount = (
        connection: SubscriptionConnection,
        ...answers: ('epoch_changed' | undefined)[]
      ) => {
        const active = connection.account.active;
        const reads = { count: 0 };
        connection.account.active = async () =>
          answers[reads.count++] === 'epoch_changed'
            ? { state: 'unavailable', reason: 'epoch_changed', pending: false }
            : active();
        return reads;
      };

      await suite.test('names an unreadable account state', async () => {
        const { host, connection, reference } = await fresh();
        const accessToken = connection.account.accessToken;
        connection.account.accessToken = () => {
          host.store.read = () =>
            Promise.reject(new Error('The store is unreadable.'));
          return accessToken();
        };
        await failed(
          await start(reference),
          'ModelAdmissionRefused',
          'unavailable',
        );
        assertNothingSent();
      });

      await suite.test('names a signed-in account it refused', async () => {
        const { connection, reference } = await fresh();
        scriptAccount(connection, 'epoch_changed');
        await failed(
          await start(reference),
          'ModelAdmissionRefused',
          'signed-in',
        );
        assertNothingSent();
      });

      await suite.test('reads a changed epoch once more', async () => {
        const { connection, reference } = await fresh();
        await connection.account.signOut();
        const reads = scriptAccount(connection, undefined, 'epoch_changed');
        const handle = await start(reference);
        await paused(handle, 'ModelReauthorizationRequired', 'signed-out');
        assert.equal(reads.count, 3);
        assertNothingSent();
        await handle.terminate();
      });

      await suite.test('reads a changed epoch only once more', async () => {
        const { connection, reference } = await fresh();
        await connection.account.signOut();
        const reads = scriptAccount(
          connection,
          undefined,
          'epoch_changed',
          'epoch_changed',
        );
        await failed(
          await start(reference),
          'ModelAdmissionRefused',
          'unavailable',
        );
        assert.equal(reads.count, 3);
        assertNothingSent();
      });

      await suite.test(
        'spends the selections of every connection on a failure',
        async () => {
          const { reference, ledger } = await fresh('server-error');
          const second = await connect('chatgpt-second', ledger);
          await failed(
            await start(reference),
            'ModelRequestFailed',
            'transient',
          );
          provider.script('complete');
          events.length = 0;
          await failed(
            await start(second.reference),
            'ModelAdmissionRefused',
            'selection-blocked',
          );
          assertNothingSent();
          await succeeded(await start(await second.connection.select()));
        },
      );

      /** Two Workflows paused on one suspended connection, then the cause fixed. */
      async function pausedPair() {
        const { connection } = await fresh();
        connection.suspend(true);
        const reference = await connection.select();
        const pair = [await start(reference), await start(reference)] as const;
        for (const handle of pair)
          await paused(
            handle,
            'ModelPermissionSuspended',
            'restricted-by-installation',
          );
        connection.suspend(false);
        return { connection, pair };
      }

      await suite.test(
        'resumes paused Workflows with one selection',
        async () => {
          const { connection, pair } = await pausedPair();
          const reference = await connection.select();
          for (const handle of pair) {
            await resume(handle, reference);
            await succeeded(handle);
          }
          assert.equal(provider.received.length, 2);
        },
      );

      await suite.test(
        'fails a resume with a superseded selection',
        async () => {
          const { connection, pair } = await pausedPair();
          const superseded = await connection.select();
          const current = await connection.select();
          await resume(pair[0], superseded);
          await failed(pair[0], 'ModelAdmissionRefused', 'selection-mismatch');
          assertNothingSent();
          await resume(pair[1], current);
          await succeeded(pair[1]);
        },
      );

      for (const behavior of [
        'quota-status',
        'quota-stream',
        'quota-error-event',
        'quota-incomplete',
      ] as const) {
        await suite.test(
          `pauses on ${behavior} and resumes with a new selection`,
          async () => {
            const { connection, reference } = await fresh(behavior);
            const handle = await start(reference);
            await paused(handle, 'ModelQuotaExhausted', 'quota-exhausted');
            assert.equal(provider.received.length, 1);
            dispatched('failed');

            provider.script('complete');
            events.length = 0;
            await failed(
              await start(reference),
              'ModelAdmissionRefused',
              'selection-blocked',
            );
            assertNothingSent();

            await resume(handle, await connection.select());
            await succeeded(handle);
            assert.equal(provider.received.length, 1);
            dispatched('succeeded');
          },
        );
      }

      await suite.test('pauses when the provider answers 401', async () => {
        const { reference } = await fresh('unauthorized');
        const handle = await start(reference);
        await paused(handle, 'ModelReauthorizationRequired', 'reauthorize');
        assert.equal(provider.received.length, 1);
        dispatched('failed');
        await handle.terminate();
      });

      for (const [behavior, reason] of [
        ['forbidden', 'operation-denied'],
        ['server-error', 'transient'],
        ['throttled', 'transient'],
        ['unavailable-stream', 'transient'],
        ['error-event', 'transient'],
        ['incomplete', 'transient'],
      ] as const) {
        await suite.test(`fails the request on ${behavior}`, async () => {
          const { reference } = await fresh(behavior);
          await failed(await start(reference), 'ModelRequestFailed', reason);
          assert.equal(provider.received.length, 1);
          dispatched('failed');
        });
      }

      for (const behavior of [
        'lose-response',
        'malformed',
        'oversized',
        'unusable-id',
      ] as const) {
        await suite.test(`leaves ${behavior} unknown`, async () => {
          const { reference } = await fresh(behavior);
          await failed(
            await start(reference),
            'ModelOutcomeUnknown',
            'uncertain-completion',
          );
          assert.equal(provider.received.length, 1);
          assert.deepEqual(phases(), [['provisional', 'started']]);
        });
      }

      await suite.test('fails a renewal the issuer cannot serve', async () => {
        const { host, issuer, reference } = await fresh();
        expire(host);
        issuer.state.onToken = () =>
          Response.json({ error: 'server_error' }, { status: 503 });
        await failed(
          await start(reference),
          'ModelAuthorizationUnavailable',
          'signed-in',
        );
        assertNothingSent();
      });

      await suite.test('refuses what the host never configured', async () => {
        const { reference } = await fresh();
        await failed(
          await start({ ...reference, connectionId: 'chatgpt-other' }),
          'UnknownModelAccount',
          'unknown-connection',
        );
        await failed(
          await start({ ...reference, selectionId: randomUUID() }),
          'ModelAdmissionRefused',
          'selection-mismatch',
        );
        assertNothingSent();
      });

      await suite.test('refuses an input it was not written for', async () => {
        const { reference } = await fresh();
        await failed(
          await start(reference, 'goodbye'),
          'ModelAdmissionRefused',
          'invalid-input',
        );
        assertNothingSent();
      });

      await suite.test('accepts a resume only while paused', async () => {
        const { connection, reference } = await fresh('hold');
        const handle = await start(reference);
        await until(() => provider.received.length === 1);
        assert.deepEqual(await status(handle), { status: 'running' });
        await resumeRefused(handle, await connection.select(), /not paused/);
        provider.release();
        await succeeded(handle);

        connection.suspend(true);
        const second = await connection.select();
        const waiting = await start(second);
        await paused(
          waiting,
          'ModelPermissionSuspended',
          'restricted-by-installation',
        );
        await resumeRefused(
          waiting,
          { ...second, connectionId: 'chatgpt-other', selectionId: 'other' },
          /another connection/,
        );
        await resumeRefused(waiting, second, /already used/);
        for (const malformed of [
          { ...second, selectionId: 7 as unknown as string },
          { ...second, selectionId: 'unused', revision: 1.5 },
        ])
          await resumeRefused(waiting, malformed, /malformed/);
        // Still suspended, so the Workflow pauses again, and neither selection can return.
        const third = await connection.select();
        await resume(waiting, third);
        await until(async () => (await activityFailures(waiting)).length === 2);
        await paused(
          waiting,
          'ModelPermissionSuspended',
          'restricted-by-installation',
        );
        await resumeRefused(waiting, second, /already used/);
        await resumeRefused(waiting, third, /already used/);
        connection.suspend(false);
        provider.script('hold');
        const last = await connection.select();
        const answers = await Promise.allSettled([
          resume(waiting, last),
          resume(waiting, last),
        ]);
        assert.deepEqual(answers.map(({ status }) => status).sort(), [
          'fulfilled',
          'rejected',
        ]);
        await until(() => provider.received.length === 1);
        provider.release();
        await succeeded(waiting);
        assert.equal(provider.received.length, 1);
      });

      await suite.test('cancels a call in flight', async () => {
        const { reference } = await fresh('hold');
        const handle = await start(reference);
        await until(() => provider.received.length === 1);
        await handle.cancel();
        await assert.rejects(handle.result(), (error) => {
          surfaces.push(error);
          assert.ok(error instanceof WorkflowFailedError);
          return error.cause instanceof CancelledFailure;
        });
        const fetched = await history(handle);
        assert.ok(
          fetched.events?.some(
            (event) => event.activityTaskCanceledEventAttributes,
          ),
        );
        assert.deepEqual(phases(), [['provisional', 'started']]);
        // The outcome is unknown, so the selection is spent.
        provider.script('complete');
        await failed(
          await start(reference),
          'ModelAdmissionRefused',
          'selection-blocked',
        );
        assert.equal(provider.received.length, 0);
      });
    });

    await suite.test(
      'never touches the metered key while on the plan',
      async (t) => {
        assert.equal(meteredResolutions, 0);
        assert.equal(provider.metered, 0);
        t.diagnostic(
          `SIMULATED totals: ${JSON.stringify({ ...provider.totals, meteredRequests: provider.metered })}`,
        );
        // The key the Worker also held does work.
        await new MockActivityEnvironment({
          workflowExecution: { workflowId: 'metered', runId: randomUUID() },
        }).run(direct.invokeModel, 'account-metered', 'operation-one', 'hello');
        assert.equal(meteredResolutions, 1);
        assert.equal(provider.metered, 1);
      },
    );

    await suite.test('keeps credentials and output off every surface', () => {
      const issued = new Set(hosts.flatMap((host) => host.issuer.issuedTokens));
      const verifiers = hosts.flatMap((host) =>
        host.issuer.requests.flatMap(
          ({ form }) => form.get('code_verifier') ?? [],
        ),
      );
      // Each value was really in play, or the search below would prove nothing.
      assert.ok(issued.size > 0 && verifiers.length > 0);
      assert.ok(provider.totals.completedWithOutput > 0);
      for (const token of issued)
        assert.ok(delivered.has(token), 'an issued token never arrived');
      const spent = hosts.flatMap((host) =>
        host.issuer.requests.flatMap(
          ({ form }) => form.get('refresh_token') ?? form.get('token') ?? [],
        ),
      );
      assert.ok(spent.length > 0);
      assert.ok(
        authorizationUrls.some((url) =>
          [...issued].some(
            (token) => new URL(url).searchParams.get('id_token_hint') === token,
          ),
        ),
      );

      const render = (value: unknown) =>
        inspect(value, {
          depth: null,
          maxArrayLength: null,
          maxStringLength: null,
        });
      const searched = render([
        surfaces,
        payloads,
        logs,
        process.argv,
        process.execArgv,
      ]);
      assert.ok(searched.includes('operation-one'));
      assert.ok(searched.includes(connectionId));
      for (const secret of [...issued, ...verifiers, meteredKey, output])
        assert.ok(!searched.includes(secret), 'a secret or the output leaked');
      // Identity and endpoint stay on the Worker too.
      const stored = render(payloads);
      for (const identity of [
        'issued-client-',
        'subject-',
        'another-person',
        '@example.test',
        provider.baseURL,
      ])
        assert.ok(!stored.includes(identity), `${identity} left the Worker`);
      suite.diagnostic(
        `SIMULATED redaction scan: ${JSON.stringify({ tokens: issued.size, verifiers: verifiers.length, leaks: 0 })}`,
      );
    });
  },
);

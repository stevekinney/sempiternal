import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  cp,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  verifySemanticGatewayClaim,
  type SemanticEventV2,
} from '@lostgradient/backchannel/semantic-events-v2';
import {
  Client,
  Connection,
  WorkflowFailedError,
  type WorkflowHandle,
} from '@temporalio/client';
import {
  ActivityFailure,
  ApplicationFailure,
  defaultPayloadConverter,
} from '@temporalio/common';
import { MockActivityEnvironment } from '@temporalio/testing';
import {
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
  type LogEntry,
} from '@temporalio/worker';
import { startTemporalServer } from 'sempiternal-web/testing/server';
import { chooseLoopbackPort } from '../../tooling/loopback-port.ts';
import { toolkitExecutable } from '../../tooling/temporal-server.ts';
import {
  gatewayIdentity,
  startGatewayDouble,
  type GatewayBehavior,
  type ReceiptForgery,
} from './mediated-gateway-double.ts';

type Result = {
  status: 'succeeded' | 'failed' | 'unresolved';
  verdict: 'verified' | 'unverified';
  gateway?: { scope: string; id: string };
  requestKey?: string;
  recordId?: string;
};

type MediatedWorkflow = (
  accountRef: string,
  operationId: string,
  inputRef: string,
) => Promise<Result>;

type MediatedActivities = {
  dispatchMediatedModel(
    accountRef: string,
    operationId: string,
    inputRef: string,
  ): Promise<Result>;
  lookUpMediatedReceipt(
    accountRef: string,
    operationId: string,
  ): Promise<Result>;
};

type StagedMediated = {
  createMediatedModelActivities(
    options: Record<string, unknown>,
  ): MediatedActivities;
};

type StagedDirect = {
  createModelActivities(options: {
    accounts: ReadonlyMap<string, { endpoint: string; secretRef: string }>;
    resolveKey(): string;
    acceptRevisionTwo(event: SemanticEventV2): boolean;
  }): {
    invokeModel(
      accountRef: string,
      operationId: string,
      fixtureInput: 'hello',
    ): Promise<string>;
  };
};

const namespace = 'mediated-model';
const taskQueue = 'mediated-model';
const account = 'account-mediated';
const connectionReference = { scope: 'simulated', id: 'connection-one' };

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

function claimedGateway(event: SemanticEventV2) {
  assert.equal(event.kind, 'model');
  return event.observation.senderClaim.enforcement;
}

test(
  'mediates a model call through a simulated gateway',
  { timeout: 300_000 },
  async (suite) => {
    const logs: LogEntry[] = [];
    Runtime.install({
      logger: new DefaultLogger('INFO', (entry) => logs.push(entry)),
    });
    const canaries = {
      credential: `gateway-credential-${randomUUID()}`,
      authorizationCanary: `Signature authorization-${randomUUID()}`,
      input: `model-input-${randomUUID()}`,
      output: `model-output-${randomUUID()}`,
    };
    const surfaces: unknown[] = [];

    // The real path, because the Workflow bundler cannot follow macOS's linked temp folder.
    const staged = await realpath(
      await mkdtemp(join(tmpdir(), 'mediated-model-example-')),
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
    const { createMediatedModelActivities } = (await load(
      'mediated.ts',
    )) as StagedMediated;

    await using gateway = await startGatewayDouble(canaries);
    const events: SemanticEventV2[] = [];
    const refusedEndpoint = `http://127.0.0.1:${await chooseLoopbackPort()}`;
    const configured = (endpoint: string) => ({
      connection: connectionReference,
      gateway: gatewayIdentity,
      endpoint,
      secretRef: 'gateway-key',
      provider: 'simulated',
      model: 'fixture-model',
      billing: 'platform',
    });
    let leak = false;
    const leaked = () =>
      new Error(
        `${canaries.credential} ${canaries.authorizationCanary} ${canaries.input} ${canaries.output}`,
      );
    const activities = createMediatedModelActivities({
      temporalConnectionId: 'local-demo',
      accounts: new Map([
        [account, configured(gateway.endpoint)],
        ['account-refused', configured(refusedEndpoint)],
      ]),
      requester: {
        dispatch(request: Parameters<typeof gateway.requester.dispatch>[0]) {
          if (leak) throw leaked();
          return gateway.requester.dispatch(request);
        },
        lookUp(request: Parameters<typeof gateway.requester.lookUp>[0]) {
          if (leak) throw leaked();
          return gateway.requester.lookUp(request);
        },
      },
      verifyReceipt: gateway.verifyReceipt,
      resolveGatewayCredential: () => canaries.credential,
      resolveInput: (inputRef: string) =>
        inputRef === 'input-one' ? canaries.input : undefined,
      acceptObservation(event: SemanticEventV2) {
        events.push(event);
        return true;
      },
    });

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
    const workflowsPath = join(staged, 'mediated-workflow.ts');
    const worker = await Worker.create({
      connection: workerConnection,
      namespace,
      taskQueue,
      activities,
      workflowsPath,
    });
    const client = new Client({ connection, namespace });

    const start = (accountRef = account, inputRef = 'input-one') => {
      events.length = 0;
      return client.workflow.start<MediatedWorkflow>('mediatedModelWorkflow', {
        workflowId: `mediated-${randomUUID()}`,
        taskQueue,
        workflowExecutionTimeout: '90 seconds',
        args: [accountRef, 'operation-one', inputRef],
      });
    };
    const history = async (handle: WorkflowHandle) => {
      const fetched = await handle.fetchHistory();
      surfaces.push(decodeHistory(fetched.events));
      return fetched;
    };
    const collect = async (handle: WorkflowHandle<MediatedWorkflow>) => {
      const result = await handle.result();
      surfaces.push(result, [...events]);
      await history(handle);
      return result;
    };
    const failureType = async (handle: WorkflowHandle, type: string) => {
      await assert.rejects(handle.result(), (error) => {
        surfaces.push(error, [...events]);
        assert.ok(error instanceof WorkflowFailedError);
        assert.ok(error.cause instanceof ActivityFailure);
        const cause = error.cause.cause;
        assert.ok(cause instanceof ApplicationFailure);
        assert.equal(cause.type, type);
        assert.equal(cause.nonRetryable, true);
        assert.equal(cause.cause, undefined);
        return true;
      });
      await history(handle);
    };
    const invocations = () => {
      const { admissions, providerCalls, directProviderCalls } = gateway.counts;
      return { admissions, providerCalls, directProviderCalls };
    };
    const once = { admissions: 1, providerCalls: 1, directProviderCalls: 0 };
    const none = { admissions: 0, providerCalls: 0, directProviderCalls: 0 };
    const committed = () => events.filter(({ phase }) => phase === 'committed');
    const assertVerified = (result: Result) => {
      assert.equal(result.status, 'succeeded');
      assert.equal(result.verdict, 'verified');
      assert.deepEqual(result.gateway, gatewayIdentity);
      assert.match(result.recordId ?? '', /^record-/);
      assert.equal(committed().length, 1);
      assert.equal(committed()[0]?.observationId, result.requestKey);
      assert.deepEqual(claimedGateway(committed()[0]!), {
        boundary: 'gateway',
        gateway: gatewayIdentity,
      });
    };

    await worker.runUntil(async () => {
      await suite.test(
        'approves once, and a repeated receipt is one observation',
        async (t) => {
          gateway.script({});
          const handle = await start();
          const result = await collect(handle);
          assertVerified(result);
          assert.deepEqual(invocations(), once);
          assert.equal(gateway.counts.lookups, 0);
          assert.deepEqual(
            events.map(({ phase, observationId }) => [phase, observationId]),
            [
              ['provisional', result.requestKey],
              ['committed', result.requestKey],
            ],
          );
          assert.equal(claimedGateway(events[0]!), undefined);
          const [started, finished] = events;
          assert.deepEqual(started?.identity, finished?.identity);
          // A receiver that did not authenticate this Worker as the gateway verifies nothing.
          assert.deepEqual(verifySemanticGatewayClaim(finished!, undefined), {
            status: 'unverified',
            reason: 'producer-not-authenticated-as-gateway',
          });
          t.diagnostic(
            `SIMULATED mediated: ${JSON.stringify({ invocations: invocations(), events })}`,
          );

          events.length = 0;
          const environment = new MockActivityEnvironment({
            workflowNamespace: namespace,
            namespace,
            workflowExecution: {
              workflowId: handle.workflowId,
              runId: handle.firstExecutionRunId,
            },
          });
          for (let read = 0; read < 2; read++) {
            const again = (await environment.run(
              activities.lookUpMediatedReceipt,
              account,
              'operation-one',
            )) as Result;
            assert.deepEqual(again, result);
          }
          assert.equal(committed().length, 2);
          assert.deepEqual(
            new Set(committed().map(({ observationId }) => observationId)),
            new Set([result.requestKey]),
          );
          assert.deepEqual(invocations(), once);
        },
      );

      await suite.test(
        'leaves a direct call without a gateway claim',
        async (t) => {
          gateway.script({});
          const direct: SemanticEventV2[] = [];
          const { createModelActivities } = (await load(
            'activities.ts',
          )) as StagedDirect;
          const { invokeModel } = createModelActivities({
            accounts: new Map([
              [
                'account-direct',
                {
                  endpoint: gateway.providerEndpoint,
                  secretRef: 'provider-key',
                },
              ],
            ]),
            resolveKey: () => 'fixture-provider-key',
            acceptRevisionTwo(event) {
              direct.push(event);
              return true;
            },
          });
          await new MockActivityEnvironment({
            workflowExecution: { workflowId: 'direct', runId: randomUUID() },
          }).run(invokeModel, 'account-direct', 'operation-one', 'hello');
          assert.deepEqual(invocations(), {
            admissions: 0,
            providerCalls: 1,
            directProviderCalls: 1,
          });
          assert.equal(direct.length, 1);
          assert.equal(claimedGateway(direct[0]!), undefined);
          assert.deepEqual(
            verifySemanticGatewayClaim(direct[0]!, gatewayIdentity),
            { status: 'unverified', reason: 'no-gateway-claim' },
          );
          t.diagnostic(
            `SIMULATED observed: ${JSON.stringify({ invocations: invocations(), events: direct })}`,
          );
        },
      );

      for (const forgery of [
        'request-key',
        'connection',
        'gateway',
        'signature',
      ] satisfies ReceiptForgery[]) {
        await suite.test(
          `does not accept a receipt with a wrong ${forgery}`,
          async () => {
            gateway.script({ forgery });
            const result = await collect(await start());
            assert.deepEqual(result, {
              status: 'unresolved',
              verdict: 'unverified',
            });
            assert.deepEqual(invocations(), once);
            assert.equal(gateway.counts.lookups, 3);
            assert.deepEqual(
              events.map(({ phase }) => phase),
              ['provisional'],
            );
            assert.equal(claimedGateway(events[0]!), undefined);
          },
        );
      }

      await suite.test(
        'fails a budget denial without calling the provider',
        async () => {
          gateway.script({ behavior: 'deny' });
          await failureType(await start(), 'ModelGatewayDenied');
          assert.deepEqual(invocations(), none);
          assert.equal(gateway.counts.lookups, 0);
          assert.equal(committed().length, 1);
        },
      );

      await suite.test(
        'fails a denial that only a lookup reveals',
        async () => {
          gateway.script({ behavior: 'lose-denial' });
          await failureType(await start(), 'ModelGatewayDenied');
          assert.deepEqual(invocations(), none);
          assert.equal(gateway.counts.lookups, 1);
          assert.equal(committed().length, 1);
        },
      );

      await suite.test(
        'fails a refused connection without sending anything',
        async () => {
          gateway.script({});
          await failureType(
            await start('account-refused'),
            'ModelGatewayUnavailable',
          );
          assert.deepEqual(invocations(), none);
          assert.equal(gateway.counts.lookups, 0);
          for (const event of events)
            assert.equal(claimedGateway(event), undefined);
        },
      );

      await suite.test('refuses an unknown input before dispatch', async () => {
        gateway.script({});
        await failureType(
          await start(account, 'input-unknown'),
          'ModelInputUnavailable',
        );
        assert.deepEqual(invocations(), none);
        assert.equal(events.length, 0);
      });

      for (const behavior of [
        'lose-response',
        'cut-response',
        'unavailable-response',
        'no-response',
      ] satisfies GatewayBehavior[]) {
        await suite.test(`looks up the receipt after ${behavior}`, async () => {
          gateway.script({ behavior });
          assertVerified(await collect(await start()));
          assert.deepEqual(invocations(), once);
          assert.equal(gateway.counts.lookups, 1);
        });
      }

      await suite.test(
        'looks up after a cancellation that follows admission',
        async () => {
          gateway.script({ behavior: 'slow-provider' });
          const admission = gateway.nextAdmission();
          const handle = await start();
          await admission;
          const lookedUp = gateway.nextLookup();
          await handle.cancel();
          // The first lookup finds nothing: the provider is still working.
          await lookedUp;
          gateway.releaseProvider();
          assertVerified(await collect(handle));
          assert.deepEqual(invocations(), once);
          assert.ok(gateway.counts.lookups >= 2);
          await Worker.runReplayHistory(
            { workflowsPath },
            await handle.fetchHistory(),
          );
        },
      );

      await suite.test('stays unresolved without evidence', async () => {
        gateway.script({ behavior: 'lose-response', lookupsAnswer: false });
        const result = await collect(await start());
        assert.deepEqual(result, {
          status: 'unresolved',
          verdict: 'unverified',
        });
        assert.deepEqual(invocations(), once);
        assert.equal(gateway.counts.lookups, 3);
        assert.equal(committed().length, 0);
      });

      // Everything the double was to receive and send must have crossed the wire,
      // or the search below would pass without proving anything.
      assert.ok(
        gateway.received.authorization.includes(
          `Bearer ${canaries.credential}`,
        ),
      );
      assert.ok(
        gateway.received.fixtureAuthorization.includes(
          canaries.authorizationCanary,
        ),
      );
      assert.ok(gateway.received.inputs.includes(canaries.input));
      assert.ok(gateway.received.outputs.includes(canaries.output));

      await suite.test(
        'keeps host errors out of History and logs',
        async () => {
          gateway.script({});
          leak = true;
          try {
            const result = await collect(await start());
            assert.equal(result.status, 'unresolved');
          } finally {
            leak = false;
          }
          assert.deepEqual(invocations(), none);
        },
      );
    });

    const searched = inspect([surfaces, logs], {
      depth: null,
      maxArrayLength: null,
      maxStringLength: null,
    });
    assert.ok(searched.includes('operation-one'));
    assert.ok(searched.includes('input-one'));
    for (const [name, canary] of Object.entries(canaries))
      assert.ok(!searched.includes(canary), `${name} canary leaked`);
  },
);

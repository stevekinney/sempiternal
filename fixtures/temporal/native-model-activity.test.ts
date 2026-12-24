import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WorkflowFailedError, type Client } from '@temporalio/client';
import {
  ActivityFailure,
  ApplicationFailure,
  CancelledFailure,
  defaultPayloadConverter,
} from '@temporalio/common';
import { MockActivityEnvironment } from '@temporalio/testing';
import { DefaultLogger, Runtime, type LogEntry } from '@temporalio/worker';
import { toolkitExecutable } from '../../tooling/temporal-server.ts';
import type { SemanticEvent } from 'sempiternal-web/server';

type StagedExample = {
  demoAccountRef: string;
  withNativeModelExample(
    options: {
      demoKey: string;
      demoResponse: string;
      resolveKey(secretRef: string): string | undefined;
      serverExecutable: string;
      captureMetadata: boolean;
    },
    run: (context: {
      client: Client;
      taskQueue: string;
      observations: readonly SemanticEvent[];
      providerCalls(): number;
      providerAddress: string;
      temporalAddress: string;
    }) => Promise<void>,
  ): Promise<void>;
};

type ModelWorkflow = (
  accountRef: string,
  operationId: string,
  fixtureInput: 'hello',
) => Promise<string>;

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

async function assertReleased(address: string) {
  const port = Number(address.split(':').at(-1));
  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port, timeout: 1_000 });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', reject);
      socket.once('timeout', () =>
        socket.destroy(new Error('Connection timed out.')),
      );
    }),
    { code: 'ECONNREFUSED' },
  );
}

test(
  'runs the native example twice, redacts key failures, and releases both servers',
  { timeout: 180_000 },
  async () => {
    const logs: LogEntry[] = [];
    const logger = new DefaultLogger('INFO', (entry) => logs.push(entry));
    Runtime.install({ logger });
    const staged = await mkdtemp(join(tmpdir(), 'native-model-example-'));
    try {
      // Stage the actual standalone example beside the fixture's installed modules.
      await cp(
        new URL(
          '../../documentation/examples/native-model-activity/',
          import.meta.url,
        ),
        staged,
        {
          recursive: true,
          // The direct example runs without the opt-in mediated and plan ones.
          filter: (source) =>
            !/^(mediated|subscription)/.test(basename(source)),
        },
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
      const { withNativeModelExample, demoAccountRef } = (await import(
        pathToFileURL(join(staged, 'run.ts')).href
      )) as StagedExample;
      const serverExecutable = await toolkitExecutable();
      const canary = `worker-only-${randomUUID()}`;
      const responseCanary = `model-output-${randomUUID()}`;
      const simulatedCallbackFailure = new Error(
        'simulated example callback failure',
      );
      for (const failAfterVerification of [false, true]) {
        let addresses: string[] = [];
        let resolution: 'available' | 'missing' | 'failed' = 'available';
        const entryCount = logs.length;
        const evidence: unknown[] = [];
        const demo = withNativeModelExample(
          {
            serverExecutable,
            captureMetadata: true,
            demoKey: canary,
            demoResponse: responseCanary,
            resolveKey(secretRef) {
              assert.equal(secretRef, 'loopback-key');
              if (resolution === 'failed') throw new Error(canary);
              if (resolution === 'available') return canary;
            },
          },
          async ({
            client,
            taskQueue,
            observations,
            providerCalls,
            providerAddress,
            temporalAddress,
          }) => {
            addresses = [providerAddress, temporalAddress];
            const start = (accountRef: string) =>
              client.workflow.start<ModelWorkflow>('nativeModelWorkflow', {
                workflowId: `native-model-fixture-${randomUUID()}`,
                taskQueue,
                workflowExecutionTimeout: '30 seconds',
                args: [accountRef, 'fixture-operation', 'hello'],
              });

            for (const failure of [
              {
                resolution: 'available',
                account: 'unknown',
                type: 'UnknownModelAccount',
                message: 'Model account is not configured.',
              },
              {
                resolution: 'missing',
                account: demoAccountRef,
                type: 'MissingModelKey',
                message: 'Model key is missing.',
              },
              {
                resolution: 'failed',
                account: demoAccountRef,
                type: 'ModelKeyResolutionFailed',
                message: 'Model key could not be resolved.',
              },
            ] as const) {
              resolution = failure.resolution;
              const handle = await start(failure.account);
              await assert.rejects(handle.result(), (error) => {
                evidence.push(error);
                assert.ok(error instanceof WorkflowFailedError);
                assert.ok(error.cause instanceof ActivityFailure);
                const cause = error.cause.cause;
                assert.ok(cause instanceof ApplicationFailure);
                assert.equal(cause.type, failure.type);
                assert.equal(cause.message, failure.message);
                assert.equal(cause.nonRetryable, true);
                assert.equal(cause.cause, undefined);
                return true;
              });
              evidence.push(
                decodeHistory((await handle.fetchHistory()).events),
              );
              assert.equal(providerCalls(), 0);
              assert.equal(observations.length, 0);
            }

            resolution = 'available';
            const handle = await start(demoAccountRef);
            const receipt = await handle.result();
            assert.match(receipt, /^receipt_[0-9a-f]{32}$/);
            const history = (await handle.fetchHistory()).events ?? [];
            const scheduled = history.filter(
              (event) => event.activityTaskScheduledEventAttributes,
            );
            assert.equal(scheduled.length, 1);
            assert.equal(
              scheduled[0]?.activityTaskScheduledEventAttributes?.retryPolicy
                ?.maximumAttempts,
              1,
            );
            assert.equal(
              scheduled[0]?.activityTaskScheduledEventAttributes?.startToCloseTimeout?.seconds?.toString(),
              '10',
            );
            assert.equal(
              scheduled[0]?.activityTaskScheduledEventAttributes?.heartbeatTimeout?.seconds?.toString(),
              '2',
            );
            assert.equal(
              history.filter(
                (event) => event.activityTaskCompletedEventAttributes,
              ).length,
              1,
            );
            const decoded = decodeHistory(history);
            const serialized = JSON.stringify(decoded);
            assert.ok(serialized.includes(receipt));
            assert.ok(serialized.includes('fixture-operation'));
            assert.ok(serialized.includes('hello'));
            assert.equal(providerCalls(), 1);
            assert.equal(observations.length, 1);
            const event = observations[0];
            assert.equal(event?.kind, 'model');
            assert.equal(
              event.identity.execution?.reference.runId,
              handle.firstExecutionRunId,
            );
            assert.equal(
              event.identity.execution?.reference.workflowId,
              handle.workflowId,
            );
            assert.match(event.identity.attempt?.id ?? '', /:1$/);
            // Without this, a provider that sent no body would pass the leak check.
            const response = await fetch(`http://${providerAddress}/model`, {
              method: 'POST',
              headers: { authorization: `Bearer ${canary}` },
            });
            assert.ok(
              (await response.text()) === responseCanary,
              'canary body not sent',
            );
            evidence.push(decoded, receipt, observations);
            if (failAfterVerification) throw simulatedCallbackFailure;
          },
        );
        if (failAfterVerification) {
          await assert.rejects(
            demo,
            (error) => error === simulatedCallbackFailure,
          );
        } else {
          await demo;
        }
        assert.equal(addresses.length, 2);
        await Promise.all(addresses.map(assertReleased));
        const runLogs = logs.slice(entryCount);
        assert.ok(runLogs.some(({ meta }) => meta?.state === 'STOPPED'));

        const surfaces = inspect([evidence, runLogs], {
          depth: null,
          maxArrayLength: null,
          maxStringLength: null,
        });
        for (const secret of [canary, responseCanary])
          assert.ok(
            !surfaces.includes(secret),
            'decoded History, errors, results, observations and logs omit the canaries',
          );
      }

      const { createModelActivities } = (await import(
        pathToFileURL(join(staged, 'activities.ts')).href
      )) as {
        createModelActivities(options: {
          accounts: ReadonlyMap<
            string,
            { endpoint: string; secretRef: string }
          >;
          resolveKey(): string;
        }): { invokeModel: ModelWorkflow };
      };
      // Hold the HTTP response open to exercise the actual fetch cancellation
      // and deadline in an SDK Activity context.
      await using stalledProvider = createServer();
      stalledProvider.on('request', (request) => request.resume());
      stalledProvider.listen(0, '127.0.0.1');
      await once(stalledProvider, 'listening');
      const address = stalledProvider.address();
      assert.ok(address && typeof address !== 'string');
      const activities = createModelActivities({
        accounts: new Map([
          [
            demoAccountRef,
            {
              endpoint: `http://127.0.0.1:${address.port}`,
              secretRef: 'loopback-key',
            },
          ],
        ]),
        resolveKey: () => canary,
      });
      const environment = new MockActivityEnvironment(
        { heartbeatTimeoutMs: 2_000 },
        { logger },
      );
      const dispatched = once(stalledProvider, 'request', {
        signal: AbortSignal.timeout(2_000),
      });
      const cancellation = assert.rejects(
        environment.run(
          activities.invokeModel,
          demoAccountRef,
          'fixture-operation',
          'hello',
        ),
        (error) =>
          error instanceof CancelledFailure &&
          error.message === 'Model Activity canceled.',
      );
      await dispatched;
      environment.cancel();
      await cancellation;

      await assert.rejects(
        new MockActivityEnvironment(
          { heartbeatTimeoutMs: 2_000 },
          { logger },
        ).run(
          activities.invokeModel,
          demoAccountRef,
          'fixture-operation',
          'hello',
        ),
        (error) =>
          error instanceof ApplicationFailure &&
          error.type === 'ModelRequestTimedOut' &&
          error.nonRetryable,
      );
      assert.ok(!inspect(logs, { depth: null }).includes(canary));
    } finally {
      await rm(staged, { recursive: true, force: true });
    }
  },
);

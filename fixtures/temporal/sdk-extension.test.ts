import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { activityInfo } from '@temporalio/activity';
import { Client, Connection, WorkflowNotFoundError } from '@temporalio/client';
import type { PayloadCodec } from '@temporalio/common';
import {
  NativeConnection,
  Worker,
  type WorkerPlugin,
} from '@temporalio/worker';
import { startTemporalServer } from './environment.ts';
import type {
  ProbeSinks,
  sdkExtensionWorkflow,
} from './sdk-extension-workflow.ts';

const workflowsPath = fileURLToPath(
  new URL('./sdk-extension-workflow.ts', import.meta.url),
);

test(
  'SDK extension points observe execution without exporting again during replay',
  { timeout: 180_000 },
  async () => {
    const taskQueue = 'sdk-extension';
    const starts: string[] = [];
    const activityAttempts: number[] = [];
    const applicationRuns: string[] = [];
    const workflowRuns: string[] = [];
    const replayFlags: boolean[] = [];
    let outages = 0;
    let exporterAvailable = true;
    let converterAvailable = true;
    let decodedPayloads = 0;
    const codec: PayloadCodec = {
      async encode(payloads) {
        if (!converterAvailable) throw new Error('converter unavailable');
        return payloads;
      },
      async decode(payloads) {
        decodedPayloads += payloads.length;
        return payloads;
      },
    };
    const dataConverter = { payloadCodecs: [codec] };
    const sinks = {
      probe: {
        observation: {
          fn(info) {
            workflowRuns.push(info.runId);
          },
          callDuringReplay: false,
        },
        diagnostic: {
          fn(info) {
            replayFlags.push(info.unsafe.isReplaying);
          },
          callDuringReplay: true,
        },
      },
    } satisfies import('@temporalio/worker').InjectedSinks<ProbeSinks>;
    const pluginCalls: string[] = [];
    const plugin: WorkerPlugin = {
      name: 'sdk-extension-probe',
      configureWorker(options) {
        pluginCalls.push('live');
        return {
          ...options,
          interceptors: {
            workflowModules: [workflowsPath],
            activity: [
              () => ({
                inbound: {
                  execute(input, next) {
                    activityAttempts.push(activityInfo().attempt);
                    return next(input);
                  },
                },
              }),
            ],
          },
          dataConverter,
          sinks,
        };
      },
      configureReplayWorker(options) {
        pluginCalls.push('replay');
        return {
          ...options,
          interceptors: { workflowModules: [workflowsPath] },
          dataConverter,
          sinks,
        };
      },
      runWorker(worker, next) {
        pluginCalls.push('run');
        return next(worker);
      },
    };
    function exportObservation(runId: string) {
      if (!exporterAvailable) throw new Error('destination unavailable');
      applicationRuns.push(runId);
    }
    async function report(value: number): Promise<number> {
      const execution = activityInfo().workflowExecution;
      assert.ok(execution, 'the fixture activity belongs to a Workflow run');
      const { runId } = execution;
      try {
        exportObservation(runId);
      } catch {
        outages++;
      }
      return value * 2;
    }

    await using server = await startTemporalServer(['default']);
    const connection = await Connection.connect({ address: server.address });
    try {
      const client = new Client({
        connection,
        plugins: [
          {
            name: 'sdk-extension-probe',
            configureClient(options) {
              pluginCalls.push('client');
              return {
                ...options,
                dataConverter,
                interceptors: {
                  workflow: [
                    {
                      startWithDetails(input, next) {
                        starts.push(input.options.workflowId);
                        return next(input);
                      },
                    },
                  ],
                },
              };
            },
          },
        ],
      });
      const native = await NativeConnection.connect({
        address: server.address,
      });
      try {
        const worker = await Worker.create({
          connection: native,
          taskQueue,
          workflowsPath,
          activities: { report },
          plugins: [plugin],
        });
        const { history, healthyRunId, outageRunId } = await worker.runUntil(
          async () => {
            const healthy = await client.workflow.start<
              typeof sdkExtensionWorkflow
            >('sdkExtensionWorkflow', {
              workflowId: 'extension-healthy',
              taskQueue,
              args: [20],
            });
            assert.equal(await healthy.result(), 41);
            exporterAvailable = false;
            const outage = await client.workflow.start<
              typeof sdkExtensionWorkflow
            >('sdkExtensionWorkflow', {
              workflowId: 'extension-exporter-outage',
              taskQueue,
              args: [20],
            });
            assert.equal(await outage.result(), 41);
            converterAvailable = false;
            const refused = 'extension-converter-outage';
            try {
              await assert.rejects(
                client.workflow.start<typeof sdkExtensionWorkflow>(
                  'sdkExtensionWorkflow',
                  {
                    workflowId: refused,
                    taskQueue,
                    args: [20],
                  },
                ),
                /converter unavailable/,
              );
            } finally {
              converterAvailable = true;
            }
            await assert.rejects(
              client.workflow.getHandle(refused).describe(),
              WorkflowNotFoundError,
            );
            return {
              history: await healthy.fetchHistory(),
              healthyRunId: healthy.firstExecutionRunId,
              outageRunId: outage.firstExecutionRunId,
            };
          },
        );

        assert.deepEqual(starts, [
          'extension-healthy',
          'extension-exporter-outage',
          'extension-converter-outage',
        ]);
        assert.deepEqual(activityAttempts, [1, 1]);
        assert.deepEqual(applicationRuns, [healthyRunId]);
        assert.equal(outages, 1);
        assert.deepEqual(workflowRuns, [healthyRunId, outageRunId]);
        assert.deepEqual(replayFlags, [false, false]);
        const alreadyDecoded = decodedPayloads;

        await Worker.runReplayHistory(
          { workflowsPath, plugins: [plugin] },
          history,
          'extension-healthy',
        );
        assert.deepEqual(pluginCalls, ['client', 'live', 'run', 'replay']);
        assert.deepEqual(replayFlags, [false, false, true]);
        assert.deepEqual(workflowRuns, [healthyRunId, outageRunId]);
        assert.deepEqual(activityAttempts, [1, 1]);
        assert.deepEqual(applicationRuns, [healthyRunId]);
        assert.ok(
          decodedPayloads > alreadyDecoded,
          'replay decodes recorded payloads',
        );

        const plainClient = new Client({ connection });
        const plainQueue = 'sdk-extension-wrapper-only';
        const plainWorker = await Worker.create({
          connection: native,
          taskQueue: plainQueue,
          workflowsPath,
          activities: { report },
        });
        await plainWorker.runUntil(async () => {
          const handle = await plainClient.workflow.start<
            typeof sdkExtensionWorkflow
          >('sdkExtensionWorkflow', {
            workflowId: 'extension-wrapper-only',
            taskQueue: plainQueue,
            args: [20],
          });
          assert.equal(await handle.result(), 41);
        });
        assert.equal(outages, 2);
        assert.deepEqual(activityAttempts, [1, 1]);
        assert.deepEqual(workflowRuns, [healthyRunId, outageRunId]);
        assert.deepEqual(applicationRuns, [healthyRunId]);
      } finally {
        await native.close();
      }
    } finally {
      await connection.close();
    }
  },
);

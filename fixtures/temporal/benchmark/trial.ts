import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, Connection, isGrpcServiceError } from '@temporalio/client';
import { status as grpcStatus } from '@grpc/grpc-js';
import proto from '@temporalio/proto';
import Long from 'long';
import toolchain from '../../../tooling/toolchain.json' with { type: 'json' };
import { startTemporalServer, until } from '../environment.ts';
import { makeArtifactTrial } from './artifact.ts';
import { executeOffers } from './execution.ts';
import { phaseBoundaries, planOffers, type Workload } from './plan.ts';
import { runOffers, summarize, type Sample } from './runner.ts';
import { startWorker, type WorkerMessage } from './worker.ts';
import type { WorkerRole } from './worker-process.ts';

export type Candidate = {
  name: string;
  address?: string;
  tls: boolean;
  metadata: Record<string, unknown>;
};

export async function benchmarkTrial({
  workload,
  candidate,
  seed,
  smoke,
  bundle,
  repetition,
  signal,
}: {
  workload: Workload;
  candidate: Candidate;
  seed: number;
  smoke: boolean;
  bundle: string;
  repetition: number;
  signal: AbortSignal;
}) {
  const prefix = `sembench-${randomUUID()}`;
  const namespace = prefix;
  const directory = await mkdtemp(join(tmpdir(), 'temporal-benchmark-trial-'));
  const cleanup: { resource: string; passed: boolean; error?: string }[] = [];
  const workers = new Map<string, Awaited<ReturnType<typeof startWorker>>>();
  const checks: { name: string; passed: boolean; details?: unknown }[] = [];
  const errors: string[] = [];
  let samples: Sample[] = [];
  let offeredFrom: string | null = null;
  const backlog: Array<{
    phaseAtMs: number | 'drain';
    observedAtMs: number;
    queue: string;
    approximateCount: string | null;
    error?: string;
  }> = [];
  let serverVersion: string | null = null;
  let server: Awaited<ReturnType<typeof startTemporalServer>> | undefined;
  let connection: Connection | undefined;
  let artifact: Awaited<ReturnType<typeof makeArtifactTrial>> | undefined;
  let namespaceCreated = false;

  async function clean(resource: string, operation: () => Promise<unknown>) {
    try {
      await operation();
      cleanup.push({ resource, passed: true });
    } catch (error) {
      cleanup.push({ resource, passed: false, error: errorMessage(error) });
    }
  }

  try {
    signal.throwIfAborted();
    server =
      candidate.address === undefined
        ? await startTemporalServer([namespace], {
            flags: toolchain.featureFlags.standard,
            database: join(directory, 'temporal.sqlite'),
          })
        : undefined;
    const address = candidate.address ?? server!.address;
    const apiKey = candidate.address
      ? process.env.BENCHMARK_API_KEY
      : undefined;
    connection = await Connection.connect({
      address,
      tls: candidate.tls,
      apiKey,
      connectTimeout: 10_000,
    });
    const client = new Client({ namespace, connection });
    const service = connection.workflowService;
    const system = await connection.withDeadline(Date.now() + 10_000, () =>
      service.getSystemInfo({}),
    );
    serverVersion = system.serverVersion ?? null;
    if (candidate.address) {
      await connection.withDeadline(Date.now() + 10_000, () =>
        service.registerNamespace({
          namespace,
          description: 'Owned disposable benchmark namespace',
          workflowExecutionRetentionPeriod: { seconds: Long.fromInt(86_400) },
        }),
      );
      namespaceCreated = true;
      await until(
        'benchmark namespace registration',
        (signal) =>
          connection!.withAbortSignal(signal, async () => {
            try {
              await service.describeNamespace({ namespace });
              return true;
            } catch (error) {
              if (!namespaceMissing(error)) throw error;
              return false;
            }
          }),
        Boolean,
      );
    }

    const environment = {
      ...process.env,
      BENCHMARK_TLS: candidate.tls ? '1' : '0',
      BENCHMARK_API_KEY: apiKey,
    };
    const started = new Map<string, string>();
    const retries = new Set<string>();
    const activityCompletions: number[] = [];
    let failureStarted!: (id: string) => void;
    const firstInFlight = new Promise<string>((resolve) => {
      failureStarted = resolve;
    });
    let origin = Number.POSITIVE_INFINITY;
    const onMessage = (message: WorkerMessage) => {
      if (
        message.type === 'in-flight' &&
        message.attempt === 1 &&
        Date.now() >= origin + 20_000
      ) {
        failureStarted(message.workflowId);
      }
    };

    const start = async (suffix: string, role: WorkerRole) => {
      const queue = `${prefix}-${suffix}`;
      const worker = await startWorker({
        address,
        namespace,
        queue,
        role,
        bundle,
        onMessage,
        environment,
      });
      workers.set(suffix, worker);
    };
    const restart = async (
      suffix: string,
      role: WorkerRole,
      delay: number,
      abrupt: boolean,
    ) => {
      await workers.get(suffix)!.stop(abrupt);
      workers.delete(suffix);
      if (delay) await sleep(delay, undefined, { signal });
      await start(suffix, role);
      return Date.now();
    };

    switch (workload) {
      case 'artifact':
        artifact = await makeArtifactTrial(client, namespace, directory, seed);
        break;
      case 'noisy-tenant':
        await start('activity', 'fairness');
        break;
      case 'worker-failure':
        await start('workflow', 'workflow');
        await start('activity', 'recovery');
        break;
      case 'fan-out':
        await start('workflow', 'workflow');
        await start('child', 'workflow');
        break;
      case 'agent-loop':
        break;
      default:
        await start('workflow', 'combined');
    }

    const schedule = planOffers(workload, smoke);
    const execute = executeOffers({
      workload,
      client,
      connection,
      address,
      namespace,
      prefix,
      seed,
      directory,
      artifact,
      mcpArguments: [
        ...(candidate.tls ? ['--tls'] : []),
        ...(apiKey && process.env.BENCHMARK_MCP_TOKEN_FILE
          ? ['--bearer-token-file', process.env.BENCHMARK_MCP_TOKEN_FILE]
          : []),
      ],
      onStarted: (id, runId) => started.set(id, runId),
      onRetry: (id) => retries.add(id),
      onActivityCompletion: (completedAt) =>
        activityCompletions.push(completedAt),
    });
    let fault:
      { atMs: number; restartedAtMs: number; workflowId?: string } | undefined;

    const runFault = async () => {
      if (workload === 'long-timer') {
        await sleep(30_000, undefined, { signal });
        await until(
          'all benchmark timer starts',
          async (signal) =>
            connection!.withAbortSignal(signal, async () => {
              if (started.size !== schedule.length) return false;
              const ready = await Promise.all(
                [...started].map(async ([id, runId]) => {
                  const { events } = await client.workflow
                    .getHandle(id, runId)
                    .fetchHistory();
                  return events?.some(
                    (event) => event.timerStartedEventAttributes,
                  );
                }),
              );
              return ready.every(Boolean);
            }),
          Boolean,
        );
        const atMs = Date.now() - origin;
        const restartedAtMs =
          (await restart('workflow', 'combined', 0, false)) - origin;
        fault = { atMs, restartedAtMs };
      }
      if (workload === 'worker-failure') {
        const controller = new AbortController();
        try {
          const workflowId = await Promise.race([
            firstInFlight,
            sleep(35_000, undefined, {
              signal: AbortSignal.any([signal, controller.signal]),
            }).then(() => {
              throw new Error(
                'No in-flight Activity found in the fault window',
              );
            }),
          ]);
          const atMs = Date.now() - origin;
          const restartedAtMs =
            (await restart('activity', 'recovery', 5_000, true)) - origin;
          fault = { workflowId, atMs, restartedAtMs };
        } finally {
          controller.abort();
        }
      }
    };

    const taskQueueTypes = proto.temporal.api.enums.v1.TaskQueueType;
    const queueTypes = [...workers.keys()].flatMap((suffix) => {
      const workflow = {
        suffix,
        taskQueueType: taskQueueTypes.TASK_QUEUE_TYPE_WORKFLOW,
      };
      const activity = {
        suffix,
        taskQueueType: taskQueueTypes.TASK_QUEUE_TYPE_ACTIVITY,
      };
      if (suffix === 'activity') return [activity];
      if (
        suffix === 'workflow' &&
        ['short-workflow', 'activity-heavy', 'burst'].includes(workload)
      ) {
        return [workflow, activity];
      }
      return [workflow];
    });
    async function observeBacklog(phaseAtMs: number | 'drain') {
      await Promise.all(
        queueTypes.map(async ({ suffix, taskQueueType }) => {
          const name = `${prefix}-${suffix}`;
          const observedAtMs = Date.now() - origin;
          const queue = `${name}/${taskQueueType === taskQueueTypes.TASK_QUEUE_TYPE_ACTIVITY ? 'activity' : 'workflow'}`;
          try {
            const { taskQueueStatus } = await connection!.withDeadline(
              Date.now() + 5_000,
              () =>
                service.describeTaskQueue({
                  namespace,
                  taskQueue: { name },
                  taskQueueType,
                  includeTaskQueueStatus: true,
                }),
            );
            backlog.push({
              phaseAtMs,
              observedAtMs,
              queue,
              approximateCount:
                taskQueueStatus?.backlogCountHint?.toString() ?? null,
            });
          } catch (error) {
            backlog.push({
              phaseAtMs,
              observedAtMs,
              queue,
              approximateCount: null,
              error: errorMessage(error),
            });
          }
        }),
      );
    }

    origin = Date.now();
    offeredFrom = new Date(origin).toISOString();
    const boundaries = queueTypes.length ? phaseBoundaries(schedule) : [];
    const [run, injected] = await Promise.allSettled([
      runOffers(schedule, execute, { origin, signal }),
      runFault(),
      ...boundaries.map(async (offset) => {
        await sleep(Math.max(0, origin + offset - Date.now()), undefined, {
          signal,
        });
        await observeBacklog(offset);
      }),
    ]);
    if (run.status === 'fulfilled') samples = run.value;
    else errors.push(errorMessage(run.reason));
    if (injected.status === 'rejected')
      errors.push(errorMessage(injected.reason));
    await observeBacklog('drain');

    if (workload === 'worker-failure') {
      const resumedAt = fault ? origin + fault.restartedAtMs : Infinity;
      const firstCompletion = Math.min(
        ...activityCompletions.filter((at) => at >= resumedAt),
      );
      checks.push({
        name: 'in-flight Activity retried and successful completion resumed',
        passed: Boolean(
          fault?.workflowId &&
          retries.has(fault.workflowId) &&
          firstCompletion - resumedAt <= 15_000,
        ),
        details: {
          fault,
          retryCount: retries.size,
          firstCompletionAfterRestartMs: Number.isFinite(firstCompletion)
            ? firstCompletion - resumedAt
            : null,
        },
      });
    }
    if (workload === 'long-timer') {
      checks.push({
        name: 'Worker cycled after all starts and before first due time',
        passed: Boolean(fault && fault.restartedAtMs < 300_000),
        details: fault,
      });
    }
    if (workload === 'noisy-tenant') {
      const buckets = Array.from({ length: 6 }, () => new Set<string>());
      for (const sample of samples) {
        const dispatch = sample.milestones.find(
          ({ name }) => name === 'dispatch',
        );
        if (dispatch)
          buckets[
            Math.floor((sample.atMs + dispatch.latencyMs - 15_000) / 5_000)
          ]?.add(sample.cohort);
      }
      checks.push({
        name: 'both fairness keys progressed in each overlap bucket',
        passed: buckets.every((bucket) => bucket.size === 2),
        details: buckets.map((bucket) => [...bucket].sort()),
      });
    }
  } catch (error) {
    errors.push(errorMessage(error));
  } finally {
    for (const [queue, worker] of workers)
      await clean(`worker:${queue}`, () => worker.stop());
    if (artifact) await clean('artifact HTTP server', () => artifact!.close());
    if (namespaceCreated && connection) {
      await clean('owned candidate namespace', async () => {
        await connection!.withDeadline(Date.now() + 15_000, () =>
          connection!.operatorService.deleteNamespace({
            namespace,
            namespaceDeleteDelay: { seconds: Long.ZERO },
          }),
        );
        await until(
          'deleted benchmark namespace',
          (signal) =>
            connection!.withAbortSignal(signal, async () => {
              try {
                await connection!.workflowService.describeNamespace({
                  namespace,
                });
                return false;
              } catch (error) {
                if (!namespaceMissing(error)) throw error;
                return true;
              }
            }),
          Boolean,
        );
      });
    }
    if (connection) await clean('client connection', () => connection!.close());
    if (server) await clean('embedded server', () => server!.close());
    await clean('trial directory', () =>
      rm(directory, { recursive: true, force: true }),
    );
  }

  return {
    repetition,
    smoke,
    workload,
    namespace,
    serverVersion,
    offeredFrom,
    samples,
    summary: summarize(samples),
    checks,
    backlog: backlog.toSorted(
      (a, b) =>
        a.observedAtMs - b.observedAtMs || a.queue.localeCompare(b.queue),
    ),
    errors,
    cleanup,
    passed:
      errors.length === 0 &&
      samples.length === planOffers(workload, smoke).length &&
      samples.every((sample) => sample.outcome === 'passed') &&
      checks.every((check) => check.passed) &&
      cleanup.every((item) => item.passed),
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function namespaceMissing(error: unknown) {
  return isGrpcServiceError(error) && error.code === grpcStatus.NOT_FOUND;
}

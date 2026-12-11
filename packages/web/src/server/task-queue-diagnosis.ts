import { setTimeout as delay } from 'node:timers/promises';
import proto from '@temporalio/proto';
import { z } from 'zod';
import type {
  Operation,
  OperationInput,
  OperationOutput,
} from '../operation.js';
import { workerOperations } from '../operations/workers.js';
import { TemporalOperationError, type OperationError } from '../protocol.js';
import type { TaskQueueReference } from '../references.js';
import { isTaskQueueSection, type TaskQueueSection } from '../task-queue.js';
import {
  taskQueueDiagnosisOperation,
  taskQueueTelemetryOperation,
  type TaskQueueDiagnosis,
} from '../task-queue-diagnosis.js';
import type { WireRecord } from '../wire.js';
import {
  installOperation,
  type CallContext,
  type OperationExecutor,
} from './execute.js';

import { explainQueueFindings } from './task-queue-findings.js';

type Row = TaskQueueDiagnosis['rows'][number];
type Sample = Row['samples'][number];
type Version = Extract<
  Sample['versions'],
  { state: 'reported' }
>['data'][number];
type FollowUp = TaskQueueDiagnosis['followUps'][number];
type Telemetry = Extract<
  OperationOutput<typeof taskQueueTelemetryOperation>,
  { state: 'reported' }
>['data'];

/** Host-owned telemetry source. Supply data for the requested queue, task type, and interval. */
export type TaskQueueTelemetry = (
  input: OperationInput<typeof taskQueueTelemetryOperation>,
  context: CallContext,
) => Promise<Telemetry | undefined>;

const unavailable = (code: OperationError['code']) => ({
  state: 'unavailable' as const,
  code,
});
const unreported = { state: 'unreported' } as const;
const observed = <Data>(data: Data) => ({ state: 'reported' as const, data });
const { WORKER_VERSIONING_MODE_VERSIONED, WORKER_VERSIONING_MODE_UNVERSIONED } =
  proto.temporal.api.enums.v1.WorkerVersioningMode;
const deploymentOptions = z.object({
  deploymentName: z.string().optional(),
  buildId: z.string().optional(),
  workerVersioningMode: z.number().optional(),
});
const legacyCapabilities = z.object({
  buildId: z.string().optional(),
  useVersioning: z.boolean().default(false),
});

function pollerTarget(observation: WireRecord): Version['target'] | undefined {
  const modern = deploymentOptions.safeParse(
    observation.deploymentOptions,
  ).data;
  if (
    modern?.workerVersioningMode === WORKER_VERSIONING_MODE_VERSIONED &&
    modern.deploymentName &&
    modern.buildId
  )
    return {
      type: 'version',
      deployment: modern.deploymentName,
      buildId: modern.buildId,
    };
  if (modern?.workerVersioningMode === WORKER_VERSIONING_MODE_UNVERSIONED)
    return { type: 'unversioned' };
  const legacy = legacyCapabilities.safeParse(
    observation.workerVersionCapabilities,
  ).data;
  if (legacy?.useVersioning && legacy.buildId)
    return { type: 'legacy-version', version: legacy.buildId };
  if (legacy?.useVersioning === false) return { type: 'unversioned' };
}

function sameVersion(left: Version['target'], right: Version['target']) {
  switch (left.type) {
    case 'unversioned':
      return right.type === 'unversioned';
    case 'version':
      return (
        right.type === 'version' &&
        left.deployment === right.deployment &&
        left.buildId === right.buildId
      );
    case 'legacy-version':
      return right.type === 'legacy-version' && left.version === right.version;
  }
}

function facts(
  observationTime: number,
  statistics: TaskQueueSection<'statistics'> | ReturnType<typeof unavailable>,
  pollers: TaskQueueSection<'pollers'> | ReturnType<typeof unavailable>,
  configuration:
    TaskQueueSection<'configuration'> | ReturnType<typeof unavailable>,
  routing: TaskQueueSection<'routing'> | ReturnType<typeof unavailable>,
): Sample {
  const types =
    'section' in pollers
      ? pollers.pollers.map(({ observation }) => pollerTarget(observation))
      : [];
  const unknownPollers = types.filter((type) => type === undefined).length;
  const targets =
    'section' in routing
      ? [
          ...(routing.ramp.type === 'active' && routing.ramp.percentage === 100
            ? []
            : [routing.current]),
          ...(routing.ramp.type === 'active' ? [routing.ramp.target] : []),
        ].filter(
          (target, index, all) =>
            all.findIndex((other) => sameVersion(other, target)) === index,
        )
      : [];
  const configured =
    configuration.state === 'reported' &&
    configuration.configuration.queueRateLimit;
  const effective =
    'section' in configuration ? configuration.effectiveRateLimit : undefined;
  return {
    observedAt: observationTime,
    statistics:
      statistics.state === 'reported'
        ? (() => {
            const { observation: _observation, ...values } =
              statistics.statistics;
            return observed(values);
          })()
        : statistics.state === 'unreported'
          ? unreported
          : statistics,
    pollers:
      'section' in pollers
        ? observed({
            count: types.length,
            versionKnownCount: types.length - unknownPollers,
          })
        : pollers,
    configuration: !('section' in configuration)
      ? configuration
      : configured || effective
        ? observed({
            ...(configured &&
              configured.mode === 'limited' && {
                configuredRequestsPerSecond: configured.requestsPerSecond,
              }),
            ...(effective && {
              effectiveRequestsPerSecond: effective.requestsPerSecond,
              source: effective.source,
            }),
          })
        : unreported,
    routing:
      'section' in routing
        ? observed({ current: routing.current, ramp: routing.ramp })
        : routing,
    versions: !('section' in routing)
      ? routing
      : !('section' in pollers)
        ? pollers
        : observed(
            targets.map((target) => ({
              target,
              count: types.filter((type) => type && sameVersion(target, type))
                .length,
              unknownPollers,
            })),
          ),
  };
}

function reader(execute: OperationExecutor['execute'], context: CallContext) {
  return async <Input extends z.ZodType, Output extends z.ZodType>(
    operation: Operation<Input, Output>,
    input: z.input<Input>,
  ) => {
    const result = await execute(
      operation.descriptor.id,
      input,
      context.request.scope,
      context.request,
      {
        signal: context.signal,
        timeoutMs: Math.max(1, context.deadline - Date.now()),
      },
    );
    return result.ok
      ? observed(operation.output.parse(result.data))
      : unavailable(result.error.code);
  };
}

function section<Section extends TaskQueueSection['section']>(
  read: ReturnType<typeof reader>,
  queue: TaskQueueReference,
  section: Section,
) {
  return read(workerOperations.queueSection, { queue, section }).then(
    (result) => {
      if (result.state === 'unavailable') return result;
      if (!isTaskQueueSection(result.data, section))
        return unavailable('INVALID_RESPONSE');
      return result.data;
    },
  );
}

const slotFields = z.object({
  currentAvailableSlots: z.number().int().min(-1).default(0),
  currentUsedSlots: z.number().int().nonnegative().default(0),
});
const hostFields = z.object({
  currentHostCpuUsage: z.number().min(0).max(1).optional(),
  currentHostMemUsage: z.number().min(0).max(1).optional(),
});

async function workerInventory(
  read: ReturnType<typeof reader>,
  queue: TaskQueueReference,
) {
  const { namespace, taskQueue } = queue;
  const literal = taskQueue
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "''")
    .replaceAll('\0', '\\0');
  const result = await read(workerOperations.list, {
    namespace,
    query: `TaskQueue = '${literal}'`,
    pageSize: 10,
  });
  if (result.state === 'unavailable') return result;
  const entries = await Promise.all(
    result.data.entries
      .filter((worker) => worker.taskQueue === taskQueue)
      .slice(0, 10)
      .map(async ({ workerInstanceKey, status }) => {
        const details = await read(workerOperations.describe, {
          namespace,
          workerInstanceKey,
        });
        if (details.state === 'unavailable')
          return { workerInstanceKey, status, detailUnavailable: details.code };
        const heartbeat = details.data.heartbeat;
        if (
          heartbeat.workerInstanceKey !== workerInstanceKey ||
          heartbeat.taskQueue !== taskQueue
        )
          return {
            workerInstanceKey,
            status,
            detailUnavailable: 'INVALID_RESPONSE' as const,
          };
        return { workerInstanceKey, status: heartbeat.status, heartbeat };
      }),
  );
  return observed({
    entries,
    hasMore:
      result.data.cursor !== undefined || result.data.entries.length > 10,
  });
}

function projectWorkerInventory(
  inventory: Awaited<ReturnType<typeof workerInventory>>,
  taskType: TaskQueueReference['taskType'],
): NonNullable<Row['workers']> {
  if (inventory.state === 'unavailable') return inventory;
  return observed({
    hasMore: inventory.data.hasMore,
    entries: inventory.data.entries.map(({ heartbeat, ...entry }) => {
      if (!heartbeat) return entry;
      const slots = slotFields.safeParse(
        heartbeat.observation[`${taskType}TaskSlotsInfo`],
      ).data;
      const host = hostFields.safeParse(heartbeat.observation.hostInfo).data;
      return {
        ...entry,
        heartbeatTime: heartbeat.heartbeatTime,
        cpuUtilization: host?.currentHostCpuUsage,
        memoryUtilization: host?.currentHostMemUsage,
        ...(slots && {
          slotsUsed: slots.currentUsedSlots,
          ...(slots.currentAvailableSlots >= 0 && {
            slotsAvailable: slots.currentAvailableSlots,
          }),
        }),
      };
    }),
  });
}

function followUps(rows: Row[]): FollowUp[] {
  return rows
    .flatMap((row) => {
      const latest = row.samples.at(-1)!;
      const queue = row.queue;
      const links: FollowUp[] = (
        ['statistics', 'pollers', 'configuration', 'routing'] as const
      )
        .filter((section) => latest[section].state !== 'unavailable')
        .map((section) => ({
          operation: 'task-queue.section',
          input: { queue, section },
        }));
      if (latest.versions.state === 'reported') {
        for (const { target } of latest.versions.data) {
          if (target.type === 'version') {
            links.push({
              operation: 'deployment.describe-version',
              input: {
                namespace: queue.namespace,
                deployment: target.deployment,
                buildId: target.buildId,
                reportTaskQueueStats: true,
              },
            });
          }
        }
      }
      if (row.workers?.state === 'reported')
        for (const { workerInstanceKey } of row.workers.data.entries)
          links.push({
            operation: 'worker.describe',
            input: { namespace: queue.namespace, workerInstanceKey },
          });
      return links;
    })
    .filter(
      (link, index, all) =>
        all.findIndex(
          (other) => JSON.stringify(other) === JSON.stringify(link),
        ) === index,
    )
    .slice(0, 30);
}

/** Install bounded queue diagnostics and an optional authorized telemetry adapter. */
export function installTaskQueueDiagnosis(
  execute: OperationExecutor['execute'],
  telemetry?: TaskQueueTelemetry,
) {
  return [
    ...(telemetry
      ? [
          installOperation(
            taskQueueTelemetryOperation,
            async (input, context) => {
              const result = await telemetry(input, context);
              if (!result) return unreported;
              if (
                result.observedAt < input.from ||
                result.observedAt > input.to
              )
                return unavailable('INVALID_RESPONSE');
              return observed(result);
            },
          ),
        ]
      : []),
    installOperation(taskQueueDiagnosisOperation, async (input, context) => {
      const read = reader(execute, context);
      const { queue, taskType, sampleIntervalMs } = input;
      const targets: TaskQueueReference[] = (
        taskType ? [taskType] : (['workflow', 'activity'] as const)
      ).map((taskType) => ({ ...queue, taskType }));
      const check = async (queue: TaskQueueReference) => {
        try {
          await context.checkAuthorization(
            taskQueueDiagnosisOperation.descriptor,
            queue,
            {
              ...input,
              taskType: queue.taskType,
            },
          );
        } catch (error) {
          if (
            error instanceof TemporalOperationError &&
            (error.detail.code === 'UNAUTHENTICATED' ||
              error.detail.code === 'FORBIDDEN')
          )
            return unavailable(error.detail.code);
          throw error;
        }
      };
      const access = await Promise.all(targets.map(check));
      const deniedSample = (error: ReturnType<typeof unavailable>) =>
        facts(Date.now(), error, error, error, error);
      const sample = (queue: TaskQueueReference, index: number) => {
        const denied = access[index];
        if (denied) return Promise.resolve(deniedSample(denied));
        return Promise.all([
          section(read, queue, 'statistics'),
          section(read, queue, 'pollers'),
          section(read, queue, 'configuration'),
          section(read, queue, 'routing'),
        ]).then((sections) => facts(Date.now(), ...sections));
      };
      const first = await Promise.all(targets.map(sample));
      if (sampleIntervalMs)
        await delay(sampleIntervalMs, undefined, { signal: context.signal });
      const second = sampleIntervalMs
        ? await Promise.all(targets.map(sample))
        : undefined;
      // The inventory query and exact worker reads are namespace-scoped and independently authorized.
      const inventoryTarget = targets.find(
        (_, index) => access[index] === undefined,
      );
      const inventory = inventoryTarget
        ? await workerInventory(read, inventoryTarget)
        : undefined;
      const rows = await Promise.all(
        targets.map(async (queue, index): Promise<Row> => {
          const samples = second
            ? [first[index]!, second[index]!]
            : [first[index]!];
          const to = samples.at(-1)!.observedAt;
          const result =
            telemetry && access[index] === undefined
              ? await read(taskQueueTelemetryOperation, {
                  queue,
                  from: Math.max(0, to - 60_000),
                  to,
                })
              : undefined;
          const denied = access[index] ?? (await check(queue));
          if (denied) {
            const samples = [deniedSample(denied)];
            return { queue, samples, findings: explainQueueFindings(samples) };
          }
          const metrics = result?.state === 'reported' ? result.data : result;
          return {
            queue,
            samples,
            ...(metrics && { telemetry: metrics }),
            // Expose slot counts only for the task type requested from Worker Registry.
            ...(inventory && {
              workers: projectWorkerInventory(inventory, queue.taskType),
            }),
            findings: explainQueueFindings(samples, metrics),
          };
        }),
      );
      return {
        queue,
        observedAt: Date.now(),
        rows,
        followUps: followUps(rows),
        summary: rows
          .map((row) => `${row.queue.taskType}: ${row.findings[0]!.summary}`)
          .join(' '),
      };
    }),
  ];
}

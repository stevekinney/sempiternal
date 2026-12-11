import { createReadResource, type ReadResource } from 'temporal-svelte';
import {
  batchOperations,
  deploymentOperations,
  namespaceOperations,
  scheduleOperations,
  workerOperations,
  workflowOperations,
  type OperationTransport,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';
import {
  type BatchFinding,
  type FailedRunCounts,
  type QueueFinding,
  type RampFinding,
  type ScheduleFinding,
  failedRunWindows,
} from '../lib/attention-model.js';
import {
  batchFinding,
  queueFinding,
  queuesOfRuns,
  rampFinding,
  recentScheduleRuns,
  scheduleFinding,
} from '../lib/findings.js';

type Options = {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
};

/** The most Task Queues, schedules and batches one pass reads past the listing, so the fan-out stays bounded. */
export const queueLimit = 8;
export const batchLimit = 5;
const pageSize = 100;

const freshness = { staleAfterMs: 60_000, focus: true, reconnect: true };

/**
 * One source of Attention: a read that belongs to one row. Each is its own resource, so a source
 * that fails or is slow leaves every other row as it was. The namespace comes from the scope, and
 * `read` receives the transport, the namespace and the scope's connection.
 */
function createSource<Data>(
  options: Options & { id: string },
  read: (context: {
    transport: OperationTransport;
    namespace: string;
    connectionId: string;
    signal: AbortSignal;
  }) => Promise<Data>,
): ReadResource<Data> {
  const scopeKey = () => scopeKeyOf(options.transport(), options.scope());
  return createReadResource<{ scope: string }, Data>({
    operationId: options.id,
    readInput: () => ({ scope: scopeKey() }),
    key: ({ scope }) => JSON.stringify([scope, 'attention', options.id]),
    scopeKey: ({ scope }) => scope,
    shouldReadAutomatically: () => options.scope().namespace !== undefined,
    read: (_input, signal) =>
      read({
        transport: options.transport(),
        namespace: options.scope().namespace ?? '',
        connectionId: options.scope().connectionId,
        signal,
      }),
    freshness,
  });
}

const count = (value: string) => Number(value);

export type FailedRunsReading = FailedRunCounts & { readAt: number };

/** The two `workflow.count` reads behind the failed-runs row: the last day, and the day before it. */
export function createFailedRuns(options: Options) {
  return createSource<FailedRunsReading>(
    { ...options, id: 'attention.failed-runs' },
    async ({ transport, namespace, signal }) => {
      const windows = failedRunWindows(Date.now());
      const [current, previous] = await Promise.all(
        [windows.current, windows.previous].map((query) =>
          transport.execute(
            workflowOperations.count,
            { criteria: { namespace, query } },
            { signal },
          ),
        ),
      );
      return {
        current: count(current?.count ?? '0'),
        previous: count(previous?.count ?? '0'),
        readAt: Date.now(),
      };
    },
  );
}

export type QueuesReading = {
  findings: QueueFinding[];
  /** Queues whose own read failed, which the page says out loud instead of counting as fine. */
  unread: number;
};

/**
 * Task Queues cannot be listed, so the candidates are the ones the open runs sit on. Each gets its
 * pollers and statistics read; one with a backlog and no pollers is a finding.
 */
export function createStuckQueues(options: Options) {
  return createSource<QueuesReading>(
    { ...options, id: 'attention.stuck-queues' },
    async ({ transport, namespace, connectionId, signal }) => {
      const open = await transport.execute(
        workflowOperations.search,
        {
          criteria: { namespace, query: 'ExecutionStatus = "Running"' },
          pageSize,
        },
        { signal },
      );
      const queues = queuesOfRuns(open.entries).slice(0, queueLimit);
      const outcomes = await Promise.allSettled(
        queues.map(async (taskQueue) => {
          const queue = {
            kind: 'task-queue' as const,
            connectionId,
            namespace,
            taskQueue,
            taskType: 'workflow' as const,
          };
          const [pollers, statistics] = await Promise.all([
            transport.execute(
              workerOperations.queueSection,
              { queue, section: 'pollers' },
              { signal },
            ),
            transport.execute(
              workerOperations.queueSection,
              { queue, section: 'statistics' },
              { signal },
            ),
          ]);
          const polling =
            pollers.section === 'pollers' ? pollers.pollers.length : 0;
          const reported =
            statistics.section === 'statistics' &&
            statistics.state === 'reported'
              ? statistics.statistics
              : undefined;
          return queueFinding(taskQueue, {
            pollers: polling,
            backlog: reported ? count(reported.approximateBacklogCount) : 0,
            backlogAge: reported?.approximateBacklogAge,
          });
        }),
      );
      return {
        findings: outcomes.flatMap((outcome) =>
          outcome.status === 'fulfilled' && outcome.value !== undefined
            ? [outcome.value]
            : [],
        ),
        unread: outcomes.filter((outcome) => outcome.status === 'rejected')
          .length,
      };
    },
  );
}

/** `schedule.list`, whose entries already carry the status of each recent action. */
export function createFailingSchedules(options: Options) {
  return createSource<ScheduleFinding[]>(
    { ...options, id: 'attention.failing-schedules' },
    async ({ transport, namespace, signal }) => {
      const page = await transport.execute(
        scheduleOperations.list,
        { namespace, pageSize },
        { signal },
      );
      return page.entries.flatMap((entry) => {
        if (entry.paused) return [];
        const finding = scheduleFinding(
          entry.scheduleId,
          recentScheduleRuns(entry.observation),
        );
        return finding === undefined ? [] : [finding];
      });
    },
  );
}

/** `deployment.list`, keeping the deployments that route part of their traffic to a ramping build. */
export function createRampingDeployments(options: Options) {
  return createSource<RampFinding[]>(
    { ...options, id: 'attention.ramping-deployments' },
    async ({ transport, namespace, signal }) => {
      const page = await transport.execute(
        deploymentOperations.list,
        { namespace, pageSize },
        { signal },
      );
      return page.entries.flatMap((entry) => {
        const finding = rampFinding(entry);
        return finding === undefined ? [] : [finding];
      });
    },
  );
}

/** `batch.list` for the jobs that are running, with `batch.describe` for how far a few of them have got. */
export function createRunningBatches(options: Options) {
  return createSource<BatchFinding[]>(
    { ...options, id: 'attention.running-batches' },
    async ({ transport, namespace, signal }) => {
      const page = await transport.execute(
        batchOperations.list,
        { namespace, pageSize },
        { signal },
      );
      const running = page.entries.filter((entry) => entry.state === 'running');
      return Promise.all(
        running.map(async (entry, index) => {
          if (index >= batchLimit) return batchFinding(entry);
          try {
            const detail = await transport.execute(
              batchOperations.describe,
              { namespace, jobId: entry.jobId },
              { signal },
            );
            return batchFinding(entry, {
              complete: detail.completeOperationCount,
              failed: detail.failureOperationCount,
              total: detail.totalOperationCount,
            });
          } catch {
            return batchFinding(entry);
          }
        }),
      );
    },
  );
}

/** What the namespace calls itself, for the line under its name. */
export function createNamespaceDescription(options: Options) {
  return createSource<string>(
    { ...options, id: 'attention.namespace-description' },
    async ({ transport, namespace, signal }) => {
      const described = await transport.execute(
        namespaceOperations.describe,
        { namespace },
        { signal },
      );
      return described.namespaceInfo.description;
    },
  );
}

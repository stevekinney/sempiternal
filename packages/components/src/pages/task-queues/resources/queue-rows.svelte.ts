import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import { pollerFacts } from '../../task-queue/lib/pollers.js';
import {
  statisticsFacts,
  type QueueStatus,
  type QueueTaskType,
} from '../../task-queue/lib/queue-facts.js';
import { listWorkers, readSection } from '../../task-queue/operations.js';

export type QueueRow = {
  id: string;
  taskQueue: string;
  taskType: QueueTaskType;
  status: QueueStatus;
  backlog: string;
  oldest: string;
  pollers: number | undefined;
};

/** How many queues one load reads: each is read for two task types, with two reads for each. */
export const maximumQueues = 12;
const concurrency = 6;
const types: QueueTaskType[] = ['workflow', 'activity'];
const order: Record<QueueStatus, number> = {
  Stuck: 0,
  Backlog: 1,
  'Not reported': 2,
  'No backlog': 3,
};

const failure = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: listWorkers.descriptor.id,
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * The queues the worker registry names, one row for each queue and task type. A server cannot list
 * its queues, so the list is what the registry knows; each row is read with `task-queue.section`
 * for its statistics and its pollers, and the list is drawn once every row has answered.
 */
export function createQueueRows(options: {
  transport: () => OperationTransport;
  scope: () => { connectionId: string; namespace?: string | undefined };
}) {
  let rows = $state.raw<QueueRow[]>([]);
  let status = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  let error = $state.raw<OperationError | undefined>();
  let more = $state(false);
  let controller: AbortController | undefined;
  let generation = 0;

  async function load(): Promise<void> {
    const { connectionId, namespace } = options.scope();
    if (namespace === undefined) return;
    controller?.abort();
    const mine = ++generation;
    const abort = new AbortController();
    controller = abort;
    const { signal } = abort;
    status = 'loading';
    error = undefined;
    try {
      const listing = await options
        .transport()
        .execute(listWorkers, { namespace, pageSize: 50 }, { signal });
      const names = [
        ...new Set(listing.entries.map((entry) => entry.taskQueue)),
      ].filter((name) => name !== '');
      more = listing.cursor !== undefined || names.length > maximumQueues;
      const jobs = names
        .slice(0, maximumQueues)
        .flatMap((taskQueue) =>
          types.map((taskType) => ({ taskQueue, taskType })),
        );
      const found: (QueueRow | undefined)[] = Array.from(
        { length: jobs.length },
        () => undefined,
      );
      let next = 0;
      const lane = async () => {
        for (;;) {
          const index = next++;
          const job = jobs[index];
          if (job === undefined) return;
          const queue = {
            kind: 'task-queue' as const,
            connectionId,
            namespace,
            taskQueue: job.taskQueue,
            taskType: job.taskType,
          };
          const read = (section: 'statistics' | 'pollers') =>
            options
              .transport()
              .execute(readSection, { queue, section }, { signal })
              .catch(() => undefined);
          const [stats, polled] = await Promise.all([
            read('statistics'),
            read('pollers'),
          ]);
          const reported =
            stats?.section === 'statistics' && stats.state === 'reported'
              ? stats.statistics
              : undefined;
          const poll =
            polled?.section === 'pollers'
              ? pollerFacts(polled.pollers)
              : undefined;
          const facts = statisticsFacts(reported, poll, Date.now());
          found[index] = {
            id: `${job.taskQueue}/${job.taskType}`,
            ...job,
            status: facts.status,
            backlog: facts.backlog,
            oldest: facts.oldest,
            pollers: poll?.count,
          };
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(concurrency, jobs.length) }, lane),
      );
      if (mine !== generation) return;
      rows = found
        .filter((row): row is QueueRow => row !== undefined)
        .map((row, index) => ({ row, index }))
        .sort(
          (a, b) =>
            order[a.row.status] - order[b.row.status] || a.index - b.index,
        )
        .map(({ row }) => row);
      status = 'ready';
    } catch (cause) {
      if (mine !== generation) return;
      const detail = failure(cause);
      if (detail.code === 'CANCELED') return;
      error = detail;
      rows = [];
      status = 'failed';
    }
  }

  return {
    get rows() {
      return rows;
    },
    get status() {
      return status;
    },
    get error() {
      return error;
    },
    get more() {
      return more;
    },
    load,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

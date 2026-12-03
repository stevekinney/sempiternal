// What `task-queue.section` reports about each queue and task type the example names. An example, never read from a
// server. A value the server did not report is `undefined`, and the page says so; it is never drawn as zero.
export type QueueTaskType = 'workflow' | 'activity';
export type QueueStats = {
  queue: string;
  taskType: QueueTaskType;
  backlog?: number;
  /** The age of the oldest task, as the server reports it; unset when the server did not say. */
  oldest?: string;
  added?: number;
  dispatched?: number;
  pollers: number;
  lastPoll?: string;
  /** The worker the registry last saw poll it, when nothing polls it now. */
  lastWorker?: { key: string; stopped: string };
  status: 'Stuck' | 'Backlog' | 'No backlog';
};

export const queueStats: QueueStats[] = [
  { queue: 'billing', taskType: 'workflow', backlog: 1240, added: 4.1, dispatched: 0, pollers: 0, lastWorker: { key: 'billing-7', stopped: '3 min ago' }, status: 'Stuck' },
  { queue: 'orders', taskType: 'activity', backlog: 1240, oldest: '38 s', added: 31, dispatched: 18, pollers: 2, lastPoll: '1 s ago', status: 'Backlog' },
  { queue: 'orders', taskType: 'workflow', backlog: 0, added: 2.4, dispatched: 2.4, pollers: 2, lastPoll: '1 s ago', status: 'No backlog' },
  { queue: 'lab', taskType: 'workflow', backlog: 0, added: 0.2, dispatched: 0.2, pollers: 1, lastPoll: '2 s ago', status: 'No backlog' },
];

export const statsFor = (queue: string, taskType: QueueTaskType, noPollers = false): QueueStats => {
  const found = queueStats.find((item) => item.queue === queue && item.taskType === taskType) ?? queueStats.find((item) => item.queue === queue) ?? { queue, taskType, backlog: 0, added: 0.2, dispatched: 0.2, pollers: 1, lastPoll: '2 s ago', status: 'No backlog' as const };
  if (noPollers && queue !== 'billing') return { ...found, backlog: 1240, dispatched: 0, pollers: 0, lastPoll: undefined, lastWorker: { key: 'worker@lab-2', stopped: '3 min ago' }, status: 'Stuck' };
  return found;
};

export const statusTone = { Stuck: 'danger', Backlog: 'warning', 'No backlog': 'success' } as const;

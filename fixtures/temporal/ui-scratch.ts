// Scratch data for live UI specs: a uniquely named workflow, schedule or task queue in a namespace
// of the seeded live server, removed again afterwards. A spec that needs something this does not
// provide asks for a named change here instead of creating its own data.

import { randomUUID } from 'node:crypto';
import { Client, Connection, ScheduleOverlapPolicy } from '@temporalio/client';

export type Scratch = Awaited<ReturnType<typeof openScratch>>;

/** Connects to `address` and returns helpers whose names are unique to this call. */
export async function openScratch(address: string, namespace: string) {
  const connection = await Connection.connect({ address });
  const client = new Client({ connection, namespace });
  const suffix = randomUUID().slice(0, 8);
  const workflowIds: string[] = [];
  const scheduleIds: string[] = [];

  return {
    namespace,
    taskQueue: `ui-scratch-${suffix}`,
    /** A name that no other spec's scratch data shares. */
    name: (kind: string) => `ui-scratch-${kind}-${suffix}`,
    /** Starts a workflow no worker polls for, so it stays open until `close` removes it. */
    async startWorkflow(kind = 'workflow') {
      const workflowId = `ui-scratch-${kind}-${suffix}-${workflowIds.length}`;
      const handle = await client.workflow.start('uiScratchWorkflow', {
        workflowId,
        taskQueue: `ui-scratch-${suffix}`,
        args: [],
      });
      workflowIds.push(workflowId);
      return { workflowId, runId: handle.firstExecutionRunId };
    },
    /** Creates a paused schedule, so it never starts a run by itself. */
    async createSchedule(kind = 'schedule') {
      const scheduleId = `ui-scratch-${kind}-${suffix}-${scheduleIds.length}`;
      await client.schedule.create({
        scheduleId,
        spec: { intervals: [{ every: '1 day' }] },
        policies: { overlap: ScheduleOverlapPolicy.SKIP },
        state: { paused: true, note: 'Created by a UI spec' },
        action: {
          type: 'startWorkflow',
          workflowType: 'uiScratchWorkflow',
          taskQueue: `ui-scratch-${suffix}`,
          args: [],
        },
      });
      scheduleIds.push(scheduleId);
      return { scheduleId };
    },
    /** Terminates what was started and deletes what was created. */
    async close() {
      for (const id of workflowIds)
        await client.workflow
          .getHandle(id)
          .terminate('UI spec finished')
          .catch(() => undefined);
      for (const id of scheduleIds)
        await client.schedule
          .getHandle(id)
          .delete()
          .catch(() => undefined);
      await connection.close();
    },
  };
}

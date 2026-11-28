// Scratch data for live UI specs: a uniquely named namespace, workflow, schedule or worker on the
// seeded live server, removed again afterwards. A spec that needs something this does not provide
// asks for a named change here instead of creating its own data.

import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, Connection, ScheduleOverlapPolicy } from '@temporalio/client';
import { msToTs } from '@temporalio/common';
import {
  bundleWorkflowCode,
  NativeConnection,
  Worker,
} from '@temporalio/worker';

export type Scratch = Awaited<ReturnType<typeof openScratch>>;

/** Bundles the scratch workflow once, so a spec that starts a worker does not pay for bundling. */
export async function bundleScratchWorkflows(
  outputPath: string,
): Promise<void> {
  const { code } = await bundleWorkflowCode({
    workflowsPath: fileURLToPath(
      new URL('./ui-scratch-workflows.ts', import.meta.url),
    ),
  });
  writeFileSync(outputPath, JSON.stringify({ code }));
}

/** Connects to `address` and returns helpers whose names are unique to this call. */
export async function openScratch(address: string, namespace: string) {
  const connection = await Connection.connect({ address });
  const client = new Client({ connection, namespace });
  const suffix = randomUUID().slice(0, 8);
  const workflowIds: string[] = [];
  const scheduleIds: string[] = [];
  const namespaces: string[] = [];
  const workers: { stop(): Promise<void> }[] = [];
  const taskQueue = `ui-scratch-${suffix}`;

  return {
    namespace,
    taskQueue,
    /** A name that no other spec's scratch data shares. */
    name: (kind: string) => `ui-scratch-${kind}-${suffix}`,

    /** Registers a namespace of its own and waits until the server describes it. */
    async createNamespace() {
      const name = `ui-scratch-ns-${suffix}-${namespaces.length}`;
      await connection.workflowService.registerNamespace({
        namespace: name,
        workflowExecutionRetentionPeriod: msToTs('1 day'),
      });
      namespaces.push(name);
      const deadline = Date.now() + 15_000;
      for (;;) {
        try {
          await connection.workflowService.describeNamespace({
            namespace: name,
          });
          return name;
        } catch (error) {
          if (Date.now() > deadline) throw error;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
    },

    /**
     * Starts a workflow that waits to be told to finish, so it stays open until `close` removes it,
     * or, with `failing`, one that fails at once when a worker runs it (see `worker`).
     */
    async startWorkflow(
      kind = 'workflow',
      options: { failing?: boolean } = {},
    ) {
      const workflowId = `ui-scratch-${kind}-${suffix}-${workflowIds.length}`;
      const handle = await client.workflow.start(
        options.failing === true
          ? 'uiScratchFailingWorkflow'
          : 'uiScratchWorkflow',
        { workflowId, taskQueue, args: [] },
      );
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
          taskQueue,
          args: [],
        },
      });
      scheduleIds.push(scheduleId);
      return { scheduleId };
    },

    /**
     * Runs a worker for the scratch task queue. `stop` shuts it down and `start` runs a new one on
     * the same queue, which is how a spec makes pollers disappear and come back.
     */
    async worker(bundlePath: string) {
      const { code } = JSON.parse(readFileSync(bundlePath, 'utf8')) as {
        code: string;
      };
      let current: { worker: Worker; done: Promise<void> } | undefined;
      let native: NativeConnection | undefined;
      const control = {
        get running() {
          return current !== undefined;
        },
        async start() {
          if (current !== undefined) return;
          native ??= await NativeConnection.connect({ address });
          const worker = await Worker.create({
            connection: native,
            namespace,
            taskQueue,
            workflowBundle: { code },
          });
          current = { worker, done: worker.run() };
        },
        async stop() {
          const running = current;
          current = undefined;
          if (running === undefined) return;
          running.worker.shutdown();
          await running.done;
        },
      };
      workers.push({
        async stop() {
          await control.stop();
          await native?.close();
          native = undefined;
        },
      });
      await control.start();
      return control;
    },

    async workflowIsOpen(workflowId: string) {
      const description = await client.workflow
        .getHandle(workflowId)
        .describe();
      return description.status.name === 'RUNNING';
    },
    async scheduleExists(scheduleId: string) {
      for await (const schedule of client.schedule.list())
        if (schedule.scheduleId === scheduleId) return true;
      return false;
    },
    async namespaceExists(name: string) {
      try {
        await connection.workflowService.describeNamespace({ namespace: name });
        return true;
      } catch {
        return false;
      }
    },

    /** Stops workers, terminates what was started, and deletes what was created. */
    async close() {
      for (const worker of workers) await worker.stop().catch(() => undefined);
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
      for (const name of namespaces)
        await connection.operatorService
          .deleteNamespace({ namespace: name })
          .catch(() => undefined);
      await connection.close();
    },
  };
}

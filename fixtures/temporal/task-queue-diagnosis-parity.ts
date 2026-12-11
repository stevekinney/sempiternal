import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Client } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import type { Operation, WorkflowExecution } from 'sempiternal-web';
import {
  taskQueueDiagnosisOperation,
  workerOperations,
  workerFleetOperations,
  workflowExplainOperation,
  incidentCaptureOperation,
  deploymentOperations,
} from 'sempiternal-web';
import type { RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import type { createSvelteParity } from './svelte-operator-parity.ts';
import { until } from './environment.ts';
import { capacitySampleLog } from './application-manifest-fixture.ts';

type Invoke = (id: string, input: Record<string, unknown>) => Promise<unknown>;
type Compare = <Input extends z.ZodType, Output extends z.ZodType>(
  operation: Operation<Input, Output>,
  input: z.input<Input> & Record<string, unknown>,
  stable?: (result: z.output<Output>) => unknown,
) => Promise<z.output<Output>>;
const success = z.object({ ok: z.literal(true), data: z.unknown() });
const data = (response: unknown) => success.parse(response).data;

export async function verifyQueueDiagnosisParity({
  client,
  execution,
  taskQueue,
  request,
  direct,
  web,
  cli,
  tool,
  svelte,
  compare,
  address,
  capacityDirectory,
  workflowBundle,
}: {
  client: Client;
  execution: WorkflowExecution;
  taskQueue: string;
  request: RequestContext;
  direct: Invoke;
  web: Invoke;
  cli: Invoke;
  tool: Invoke;
  svelte: Awaited<ReturnType<typeof createSvelteParity>>;
  compare: Compare;
  address: string;
  capacityDirectory: string;
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const { namespace } = execution;
  const offlineQueue = `${taskQueue}-capacity`;
  const waiting = await client.workflow.start('probeWorkflow', {
    workflowId: `diagnostic-queue-${randomUUID()}`,
    taskQueue: offlineQueue,
    args: ['waiting'],
  });
  const queue = {
    kind: 'task-queue' as const,
    namespace,
    connectionId: request.scope.connectionId,
    taskQueue: offlineQueue,
  };
  const taskType = 'workflow' as const;
  const exactQueue = { ...queue, taskType };
  const diagnosisInput = { queue, taskType, sampleIntervalMs: 100 };
  try {
    await until(
      'the offline queue backlog',
      async () => {
        const response = await direct('task-queue.section', {
          queue: exactQueue,
          section: 'statistics',
        });
        return workerOperations.queueSection.output.parse(data(response));
      },
      (section) =>
        section.section === 'statistics' &&
        section.state === 'reported' &&
        BigInt(section.statistics.approximateBacklogCount) > 0n,
    );
    const desired = {
      queue: { ...exactQueue, taskType: 'activity' as const },
      queueRateLimit: {
        mode: 'set',
        requestsPerSecond: 2,
        reason: 'diagnostic parity',
      },
    };
    const configuration =
      workerOperations.changeQueueConfiguration.descriptor.id;
    data(await direct(configuration, desired));
    await until(
      'the offline queue rate limit',
      async () =>
        workerOperations.queueSection.output.parse(
          data(
            await direct('task-queue.section', {
              queue: desired.queue,
              section: 'configuration',
            }),
          ),
        ),
      (section) =>
        section.section === 'configuration' &&
        section.state === 'reported' &&
        section.configuration.queueRateLimit.mode === 'limited' &&
        section.configuration.queueRateLimit.requestsPerSecond === 2,
    );
    await compare(
      taskQueueDiagnosisOperation,
      { queue, taskType: 'activity' },
      (report) => {
        const limit = report.rows[0]?.findings.find(
          ({ code }) => code === 'rate-limit-configured',
        );
        assert.ok(limit);
        assert.match(limit.summary, /2 tasks per second/);
        return limit;
      },
    );
    const snapshot = await compare(
      taskQueueDiagnosisOperation,
      diagnosisInput,
      (report) => {
        assert.equal(report.rows[0]?.samples.length, 2);
        const [first, last] = report.rows[0]!.samples;
        assert.ok(last!.observedAt - first!.observedAt >= 100);
        assert.deepEqual(last!.pollers, {
          state: 'reported',
          data: { count: 0, versionKnownCount: 0 },
        });
        assert.equal(report.rows[0]?.telemetry?.state, 'reported');
        assert.ok(
          report.rows[0]?.findings.some(
            ({ code }) => code === 'slots-exhausted',
          ),
        );
        return {
          queue: report.rows[0]?.queue,
          missingPollers: report.rows[0]?.findings.find(
            ({ code }) => code === 'no-recent-pollers',
          ),
          followUps: report.followUps.filter(
            ({ operation }) => operation === 'task-queue.section',
          ),
        };
      },
    );
    assert.ok(
      snapshot.rows[0]?.findings.some(
        ({ code }) => code === 'no-recent-pollers',
      ),
    );
    const presentation = await svelte.queueDiagnosis(diagnosisInput);
    assert.match(presentation.summary ?? '', /zero recent pollers/);
    assert.deepEqual(
      presentation.timeline.map(({ sampleIndex, sections }) => [
        sampleIndex,
        sections.pollers,
      ]),
      [
        [0, 'reported'],
        [1, 'reported'],
      ],
    );
    assert.ok(
      presentation.followUps.some(
        ({ operation }) => operation === 'task-queue.section',
      ),
    );
    const target = {
      ...execution,
      workflowId: waiting.workflowId,
      runId: waiting.firstExecutionRunId,
    };
    await compare(workflowExplainOperation, { execution: target }, (report) => {
      assert.equal(report.taskQueue.state, 'observed');
      return (
        report.taskQueue.state === 'observed' && report.taskQueue.diagnosisInput
      );
    });
    await compare(
      incidentCaptureOperation,
      { execution: target, includeQueueDiagnosis: true },
      (report) => {
        assert.equal(report.queueDiagnosis?.state, 'captured');
        const captured =
          report.queueDiagnosis?.state === 'captured' &&
          report.queueDiagnosis.data;
        assert.ok(captured);
        assert.deepEqual(captured.queue, queue);
        assert.ok(!report.replayHistory);
        return captured.rows.map(({ queue }) => queue);
      },
    );
  } finally {
    await waiting.terminate('Task Queue diagnosis fixture cleanup');
  }

  const diagnosisId = taskQueueDiagnosisOperation.descriptor.id;
  const live = { ...queue, taskQueue };
  await compare(
    taskQueueDiagnosisOperation,
    { queue: live, taskType },
    (report) => {
      const finding = report.rows[0]?.findings.find(
        ({ code }) => code === 'insufficient-evidence',
      );
      assert.ok(finding);
      assert.ok(
        !report.rows[0]?.findings.some(
          ({ code }) => code === 'no-recent-pollers',
        ),
      );
      return finding.code;
    },
  );

  const versionQueue = { ...queue, taskQueue: `${taskQueue}-routed` };
  const deployment = `${taskQueue}-diagnostic`;
  const buildId = 'stable';
  const versionInput = { queue: versionQueue, taskType: 'activity' as const };
  const native = await NativeConnection.connect({ address });
  try {
    const worker = await Worker.create({
      connection: native,
      namespace,
      taskQueue: versionQueue.taskQueue,
      workflowBundle,
      activities: {
        async sample() {
          return 'ready';
        },
      },
      workerDeploymentOptions: {
        version: { deploymentName: deployment, buildId },
        useWorkerVersioning: true,
        defaultVersioningBehavior: 'AUTO_UPGRADE',
      },
    });
    await worker.runUntil(async () => {
      const registered = await until(
        'the version to register its poller',
        async () => {
          const result = await direct(
            deploymentOperations.describe.descriptor.id,
            { namespace, deployment },
          );
          const parsed = success.safeParse(result);
          return parsed.success
            ? deploymentOperations.describe.output.parse(parsed.data.data)
            : undefined;
        },
        (result) =>
          result?.workerDeploymentInfo.versionSummaries.some(
            (version) => version.deploymentVersion.buildId === buildId,
          ) === true,
      );
      assert.ok(registered);
      data(
        await direct(deploymentOperations.setCurrent.descriptor.id, {
          namespace,
          deployment,
          conflictToken: registered.conflictToken,
          target: { type: 'version', buildId },
        }),
      );
      await until(
        'the current deployment has a matching poller',
        async () =>
          taskQueueDiagnosisOperation.output.parse(
            data(await direct(diagnosisId, versionInput)),
          ),
        (report) => {
          const versions = report.rows[0]?.samples[0]?.versions;
          return (
            versions?.state === 'reported' &&
            versions.data.some(
              ({ target, count }) =>
                target.type === 'version' &&
                target.deployment === deployment &&
                target.buildId === buildId &&
                count > 0,
            )
          );
        },
      );
    });
  } finally {
    await native.close();
  }
  await until(
    'Temporal to remove the stopped version poller',
    async () =>
      taskQueueDiagnosisOperation.output.parse(
        data(await direct(diagnosisId, versionInput)),
      ),
    (report) =>
      report.rows[0]?.findings.some(
        ({ code }) => code === 'routed-build-no-pollers',
      ) === true,
  );
  await compare(taskQueueDiagnosisOperation, versionInput, (report) => {
    const finding = report.rows[0]?.findings.find(
      ({ code }) => code === 'routed-build-no-pollers',
    );
    assert.ok(finding);
    assert.ok(finding.summary.includes(`${deployment}/${buildId}`));
    return finding;
  });

  const readSvelte: Invoke = async (_id, input) => ({
    ok: true,
    data: await svelte.read(
      taskQueueDiagnosisOperation,
      taskQueueDiagnosisOperation.input.parse(input),
    ),
  });
  const growth = await Promise.allSettled(
    (
      [
        ['library', direct],
        ['web', web],
        ['cli', cli],
        ['mcp', tool],
        ['svelte', readSvelte],
      ] as const
    ).map(async ([surface, invoke]) => {
      const target = { ...queue, taskQueue: `${taskQueue}-growth-${surface}` };
      const sampled = invoke(diagnosisId, {
        queue: target,
        taskType,
        sampleIntervalMs: 6000,
      });
      void sampled.catch(() => {});
      try {
        await Promise.race([
          until(
            `${surface}'s first queue sample`,
            async () =>
              (
                await readFile(
                  capacitySampleLog(capacityDirectory, target.taskQueue),
                ).catch((error: unknown) => {
                  if (
                    z.object({ code: z.literal('ENOENT') }).safeParse(error)
                      .success
                  )
                    return Buffer.alloc(0);
                  throw error;
                })
              ).byteLength,
            (count) => count >= 4,
          ),
          sampled.then((report) => {
            throw new Error(
              `${surface} finished before observing growth: ${JSON.stringify(report)}`,
            );
          }),
        ]);
        const run = await client.workflow.start('probeWorkflow', {
          workflowId: `diagnostic-growth-${surface}-${randomUUID()}`,
          taskQueue: target.taskQueue,
          args: ['growing'],
        });
        try {
          const report = taskQueueDiagnosisOperation.output.parse(
            data(await sampled),
          );
          const finding = report.rows[0]?.findings.find(
            ({ code }) => code === 'backlog-growing',
          );
          assert.ok(
            finding,
            `${surface} growth observations: ${JSON.stringify(report.rows[0]?.samples)}`,
          );
          return finding;
        } finally {
          await run.terminate('Backlog growth fixture cleanup');
        }
      } finally {
        await sampled.catch(() => {});
      }
    }),
  );
  const growthFindings = growth.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
  for (const finding of growthFindings)
    assert.deepEqual(finding, growthFindings[0]);

  const { prepare, apply } = workerFleetOperations;
  for (const [surface, invoke] of [
    ['library', direct],
    ['web', web],
    ['cli', cli],
    ['mcp', tool],
  ] as const) {
    const desired = {
      queue: { ...exactQueue, taskQueue: `${offlineQueue}-${surface}` },
      replicas: 3,
    };
    const plan = prepare.output.parse(
      data(await invoke(prepare.descriptor.id, { desired })),
    );
    assert.equal(plan.observed.replicas, 1);
    const result = apply.output.parse(
      data(await invoke(apply.descriptor.id, { plan, confirm: plan.digest })),
    );
    assert.equal(result.outcome, 'completed');
    const changed = prepare.output.parse(
      data(await direct(prepare.descriptor.id, { desired })),
    );
    assert.equal(changed.observed.replicas, 3);
  }
  const svelteDesired = {
    queue: { ...exactQueue, taskQueue: `${offlineQueue}-svelte` },
    replicas: 4,
  };
  const plan = await svelte.read(prepare, { desired: svelteDesired });
  assert.equal(
    (await svelte.command(apply, { plan, confirm: plan.digest })).outcome,
    'completed',
  );
  const svelteFleet = prepare.output.parse(
    data(await direct(prepare.descriptor.id, { desired: svelteDesired })),
  );
  assert.equal(svelteFleet.observed.replicas, 4);
}

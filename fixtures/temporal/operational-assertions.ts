import { verifyWorkerDeployments } from './versioning.ts';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from '@temporalio/client';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import {
  activityOperations,
  batchOperations,
  namespaceOperations,
  nexusOperations,
  scheduleOperations,
  wireRecordSchema,
  workerOperations,
  workflowOperations,
} from 'temporal-web-core';
import { createHttpTransport } from 'temporal-web-core/http';
import {
  connectTemporal,
  createActivityOperations,
  createAdministrationOperations,
  createHttpHandler,
  createNexusOperations,
  createOperationExecutor,
  createWorkerOperations,
  createWorkflowControlOperations,
  createWorkflowOperations,
} from 'temporal-web-core/server';
import { echoHandler } from './nexus-handler.ts';
import { until } from './environment.ts';
import { verifyWorkflowRules } from './workflow-rule-assertions.ts';
import { verifyTaskQueueFairness } from './fairness-assertions.ts';
import { verifyWorkerLifecycle } from './worker-lifecycle-assertions.ts';

export async function verifyOperationalDomains(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  handlerNamespace: string;
  taskQueue: string;
  prefix: string;
  probe: { workflowId: string; runId: string };
  preview?: boolean;
  scenario?:
    'workflow-rules' | 'versioning' | 'taskqueue-fairness' | 'worker-lifecycle';
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const { environment, namespace, handlerNamespace, taskQueue, prefix } =
    options;
  const { client, connection, close } = await connectTemporal({
    address: environment.address,
  });
  const settings = { identity: 'toolkit-operations' };
  const scoped = { connection, workflowService: client.workflowService };
  const executor = createOperationExecutor([
    ...createWorkflowOperations(scoped, settings),
    ...createWorkflowControlOperations(scoped, settings.identity),
    ...createWorkerOperations(scoped, settings.identity),
    ...createActivityOperations(scoped, settings),
    ...createAdministrationOperations(
      { connection, workflowService: client.workflowService },
      settings,
    ),
    ...createNexusOperations(
      { connection, workflowService: client.workflowService },
      settings,
    ),
  ]);
  const origin = 'http://localhost';
  const context = { connectionId: 'fixture', authorizationKey: randomUUID() };
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal: 'fixture-user',
      scope: context,
      authorize: ({ resource }) =>
        !('namespace' in resource) ||
        [namespace, handlerNamespace].includes(resource.namespace)
          ? 'allowed'
          : 'forbidden',
    }),
  });
  const transport = createHttpTransport({
    endpoint: `${origin}/temporal`,
    context,
    headers: () => ({ origin }),
    fetch: (request, init) => handler(new Request(request, init)),
  });
  try {
    const workerLifecycle = () =>
      verifyWorkerLifecycle({ environment, transport, namespace, prefix });
    if (options.scenario === 'worker-lifecycle')
      return { workerLifecycle: await workerLifecycle() };
    const fairness = () =>
      verifyTaskQueueFairness({
        environment,
        transport,
        namespace,
        prefix,
        enabled: !options.preview,
      });
    if (options.scenario === 'taskqueue-fairness')
      return { fairness: await fairness() };
    const versioning = () =>
      verifyWorkerDeployments({
        address: environment.address,
        client: new Client({ connection, namespace }),
        transport,
        namespace,
        prefix,
        workflowBundle: options.workflowBundle,
      });
    if (options.scenario === 'versioning')
      return { deployment: await versioning() };
    const rules = await verifyWorkflowRules({
      transport,
      execution: {
        kind: 'workflow-execution',
        connectionId: context.connectionId,
        namespace,
        ...options.probe,
      },
      prefix,
      enabled: options.preview === true,
    });
    if (options.scenario === 'workflow-rules') return { rules };
    const queue = {
      kind: 'task-queue' as const,
      connectionId: 'fixture',
      namespace,
      taskQueue,
      taskType: 'workflow' as const,
    };
    const pollers = await transport.execute(workerOperations.queueSection, {
      queue,
      section: 'pollers',
    });
    assert.ok(Array.isArray(pollers.pollers) && pollers.pollers.length >= 1);
    const schema = await transport.execute(
      namespaceOperations.searchAttributeSchema,
      { namespace },
    );
    assert.ok(schema.customAttributes);
    const count = await transport.execute(
      namespaceOperations.systemInformation,
      {},
    );
    assert.equal(count.serverVersion, '1.32.2');
    const cluster = await transport.execute(
      namespaceOperations.clusterInformation,
      {},
    );
    assert.equal(cluster.serverVersion, count.serverVersion);
    assert.ok(
      typeof cluster.clusterId === 'string' && cluster.clusterId.length > 0,
    );
    const indexSchema = await transport.execute(
      namespaceOperations.indexSearchAttributeSchema,
      {},
    );
    assert.equal(
      typeof wireRecordSchema.parse(indexSchema.keys).WorkflowId,
      'number',
    );

    const activityId = `${prefix}-activity`;
    const activity = await transport.execute(activityOperations.start, {
      namespace,
      taskQueue,
      requestId: randomUUID(),
      activityId,
      activityType: 'echoActivity',
      startToCloseTimeout: { seconds: '10', nanos: 0 },
      arguments: { encoding: 'application', values: ['standalone'] },
    });
    const found = await transport.execute(activityOperations.result, {
      namespace,
      activityId,
      runId: activity.runId,
    });
    assert.ok(
      found.outcome,
      'Temporal reports a closed standalone Activity outcome',
    );
    const namespaceClient = new Client({ connection, namespace });
    assert.equal(
      await namespaceClient.activity
        .getHandle(activityId, activity.runId)
        .result(),
      'standalone',
    );
    const scheduleId = `${prefix}-schedule`;
    const workflowId = `${prefix}-schedule-workflow`;
    const definition = {
      timezone: 'America/Denver',
      intervals: [{ every: { seconds: '86400', nanos: 0 } }],
      overlap: 'skip' as const,
      paused: true,
      workflow: {
        workflowType: 'echoWorkflow',
        taskQueue,
        workflowId,
        arguments: { encoding: 'application' as const, values: ['schedule'] },
      },
    };
    await transport.execute(scheduleOperations.create, {
      namespace,
      scheduleId,
      requestId: randomUUID(),
      definition,
    });
    const schedule = await transport.execute(scheduleOperations.describe, {
      namespace,
      scheduleId,
    });
    const matchingTimes = await transport.execute(
      scheduleOperations.matchingTimes,
      {
        namespace,
        scheduleId,
        start: { seconds: '1893456001', nanos: 0 },
        end: { seconds: '1893628801', nanos: 0 },
      },
    );
    assert.deepEqual(matchingTimes.times, [
      { seconds: '1893542400', nanos: 0 },
      { seconds: '1893628800', nanos: 0 },
    ]);
    assert.ok(
      typeof schedule.conflictToken === 'string' &&
        schedule.conflictToken.length > 0,
    );
    await transport.execute(scheduleOperations.update, {
      namespace,
      scheduleId,
      requestId: randomUUID(),
      definition: { ...definition, notes: 'updated' },
      conflictToken: schedule.conflictToken,
    });
    await transport.execute(scheduleOperations.patch, {
      namespace,
      scheduleId,
      requestId: randomUUID(),
      change: { type: 'trigger' },
    });
    const scheduleStatus = await until(
      'schedule action',
      (signal) =>
        transport.execute(
          scheduleOperations.describe,
          { namespace, scheduleId },
          { signal },
        ),
      (result) => {
        const info = result.info;
        return (
          !!info &&
          typeof info === 'object' &&
          !Array.isArray(info) &&
          Array.isArray(info.recentActions) &&
          info.recentActions.length > 0
        );
      },
    );
    assert.ok(scheduleStatus.info);
    await transport.execute(scheduleOperations.delete, {
      namespace,
      scheduleId,
    });

    const jobId = `${prefix}-batch`;
    await transport.execute(batchOperations.start, {
      namespace,
      jobId,
      reason: 'owned zero-target fixture',
      action: 'terminate',
      target: { type: 'query', query: `WorkflowId = "${prefix}-absent"` },
      maxOperationsPerSecond: 5,
    });
    await until(
      'zero-target batch',
      (signal) =>
        transport.execute(
          batchOperations.describe,
          { namespace, jobId },
          { signal },
        ),
      (result) => result.state === 2,
    );

    const endpointName = `${prefix}-echo`;
    const handlerTaskQueue = `${prefix}-nexus-handler`;
    const created = await transport.execute(nexusOperations.createEndpoint, {
      name: endpointName,
      targetNamespace: handlerNamespace,
      taskQueue: handlerTaskQueue,
    });
    const endpoint = created.observation.endpoint;
    assert.ok(
      endpoint &&
        typeof endpoint === 'object' &&
        !Array.isArray(endpoint) &&
        typeof endpoint.id === 'string' &&
        typeof endpoint.version === 'string',
    );
    const endpointIdentity = {
      endpointId: endpoint.id,
      version: endpoint.version,
    };
    const remote = await Worker.create({
      connection: environment.nativeConnection,
      namespace: handlerNamespace,
      taskQueue: handlerTaskQueue,
      workflowsPath: fileURLToPath(new URL('./workflows.ts', import.meta.url)),
      activities: { echoActivity: async (value: string) => value },
      nexusServices: [echoHandler(prefix)],
    });
    await remote.runUntil(async () => {
      for (const operation of ['echo', 'delayed'] as const) {
        const handle = await namespaceClient.workflow.start(
          'nexusCallerWorkflow',
          {
            workflowId: `${prefix}-nexus-${operation}`,
            taskQueue,
            args: [endpointName, operation, 'integration'],
            workflowExecutionTimeout: '30s',
          },
        );
        assert.equal(
          await handle.result(),
          operation === 'echo' ? 'sync:integration' : 'async:integration',
        );
        const run = {
          kind: 'workflow-execution' as const,
          connectionId: 'fixture',
          namespace,
          workflowId: handle.workflowId,
          runId: handle.firstExecutionRunId,
        };
        const page = await transport.execute(workflowOperations.history, {
          execution: run,
        });
        const scheduled = page.entries.find(
          (event) => event.observation.nexusOperationScheduledEventAttributes,
        );
        assert.ok(scheduled);
        const attached = await transport.execute(nexusOperations.attached, {
          execution: run,
          scheduledEventId: scheduled.eventId,
        });
        assert.ok(
          Array.isArray(attached.events) && attached.events.length >= 2,
        );
      }
    });
    await transport.execute(nexusOperations.deleteEndpoint, endpointIdentity);
    const deployment = !options.preview ? await versioning() : undefined;
    return {
      activityId,
      activityRunId: activity.runId,
      scheduleId,
      batchJobId: jobId,
      deployment,
      fairness: await fairness(),
      workerLifecycle: options.preview ? undefined : await workerLifecycle(),
      rules,
      endpoint: endpointIdentity,
    };
  } finally {
    await close();
  }
}

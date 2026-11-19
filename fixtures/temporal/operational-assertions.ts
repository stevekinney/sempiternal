import { verifyWorkerDeployments } from './versioning.ts';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import {
  activityOperations,
  namespaceOperations,
  wireRecordSchema,
  workerOperations,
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
import { verifyNexus } from './nexus-assertions.ts';
import { until } from './environment.ts';
import { verifyWorkflowRules } from './workflow-rule-assertions.ts';
import { verifyTaskQueueFairness } from './fairness-assertions.ts';
import { verifyWorkerLifecycle } from './worker-lifecycle-assertions.ts';
import { verifyBatchOperations } from './batch-assertions.ts';
import { verifyScheduleOperations } from './schedule-assertions.ts';

export async function verifyOperationalDomains(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  handlerNamespace: string;
  taskQueue: string;
  prefix: string;
  probe: { workflowId: string; runId: string };
  preview?: boolean;
  scenario?:
    | 'workflow-rules'
    | 'versioning'
    | 'taskqueue-fairness'
    | 'worker-lifecycle'
    | 'batch'
    | 'schedules'
    | 'nexus';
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
  const connectionId = 'fixture';
  const fixtureTransport = (administersEndpoints: boolean) => {
    const context = { connectionId, authorizationKey: randomUUID() };
    const handler = createHttpHandler({
      origin,
      executor,
      authenticate: () => ({
        principal: administersEndpoints
          ? 'fixture-operator'
          : 'fixture-observer',
        scope: context,
        authorize: ({ resource, operation }) => {
          if (
            'namespace' in resource &&
            ![namespace, handlerNamespace].includes(resource.namespace)
          )
            return 'forbidden';
          if (
            !administersEndpoints &&
            operation.family === 'nexus-endpoint' &&
            operation.behavior === 'command'
          )
            return 'forbidden';
          return 'allowed';
        },
      }),
    });
    return createHttpTransport({
      endpoint: `${origin}/temporal`,
      context,
      headers: () => ({ origin }),
      fetch: (request, init) => handler(new Request(request, init)),
    });
  };
  const transport = fixtureTransport(true);
  try {
    const batch = () =>
      verifyBatchOperations({
        client: environment.client,
        transport,
        namespace,
        prefix,
      });
    if (options.scenario === 'batch') return { batch: await batch() };
    const schedules = () =>
      verifyScheduleOperations({ transport, namespace, prefix, taskQueue });
    if (options.scenario === 'schedules')
      return { schedule: await schedules() };
    const nexus = () =>
      verifyNexus({
        environment,
        transport,
        endpointObserver: fixtureTransport(false),
        namespace,
        handlerNamespace,
        taskQueue,
        prefix,
        workflowBundle: options.workflowBundle,
        standaloneEnabled: options.preview === true,
      });
    if (options.scenario === 'nexus') return { nexus: await nexus() };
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
        connectionId,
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
    const deployment = !options.preview ? await versioning() : undefined;
    return {
      activityId,
      activityRunId: activity.runId,
      schedule: await schedules(),
      batch: await batch(),
      deployment,
      fairness: await fairness(),
      workerLifecycle: options.preview ? undefined : await workerLifecycle(),
      rules,
      nexus: await nexus(),
    };
  } finally {
    await close();
  }
}

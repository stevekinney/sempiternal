import { verifyWorkerDeployments } from './versioning.ts';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import {
  activityOperations,
  namespaceOperations,
  wireRecordSchema,
  workerOperations,
  workflowControlOperations,
  workflowOperations,
} from 'temporal-integration';
import type { OperationTransport } from 'temporal-integration';
import { createHttpTransport } from 'temporal-integration/http';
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
} from 'temporal-integration/server';
import { verifyNexus } from './nexus-assertions.ts';
import { verifyWorkflowRules } from './workflow-rule-assertions.ts';
import { verifyTaskQueueFairness } from './fairness-assertions.ts';
import { verifyWorkerLifecycle } from './worker-lifecycle-assertions.ts';
import { verifyBatchOperations } from './batch-assertions.ts';
import { verifyScheduleOperations } from './schedule-assertions.ts';
import { operationErrorMatches, until } from './environment.ts';

async function verifyNamespaceAdministration(
  transport: OperationTransport,
  observer: OperationTransport,
  namespace: string,
) {
  const target = { namespace };
  const description = 'Owned namespace administration fixture';
  const namespaces = namespaceOperations;
  const workflows = workflowOperations;
  const forbidden = operationErrorMatches('FORBIDDEN', 'not-dispatched');
  const accepted = await transport.execute(namespaces.register, {
    ...target,
    description,
    retention: { seconds: '86400', nanos: 0 },
  });
  assert.equal(accepted.outcome, 'accepted');
  const info = wireRecordSchema.parse(
    (await observer.execute(namespaces.describe, target)).namespaceInfo,
  );
  assert.equal(info.name, namespace);
  assert.equal(info.description, description);
  await assert.rejects(observer.execute(namespaces.list, {}), forbidden);
  let cursor: string | undefined;
  let listed = false;
  for (let pages = 0; pages < 20; pages++) {
    const page = await transport.execute(namespaces.list, {
      pageSize: 1,
      cursor,
    });
    if (
      page.entries.some(
        (entry) =>
          wireRecordSchema.parse(entry.namespaceInfo).name === namespace,
      )
    ) {
      listed = true;
      break;
    }
    if (!page.cursor) break;
    assert.notEqual(page.cursor, cursor);
    cursor = page.cursor;
  }
  assert.ok(listed, 'The namespace list contains the owned namespace');

  const attributes = { FixtureAddedKeyword: 'keyword' as const };
  await assert.rejects(
    observer.execute(namespaces.addSearchAttributes, { ...target, attributes }),
    forbidden,
  );
  const customAttributes = async (signal: AbortSignal) => {
    const result = await transport.execute(
      namespaces.searchAttributeSchema,
      target,
      { signal },
    );
    return wireRecordSchema.parse(result.customAttributes ?? {});
  };
  const added = await transport.execute(namespaces.addSearchAttributes, {
    ...target,
    attributes,
  });
  assert.equal(added.outcome, 'accepted');
  await until(
    'added namespace Search Attribute',
    customAttributes,
    (schema) =>
      schema.FixtureAddedKeyword ===
      proto.temporal.api.enums.v1.IndexedValueType.INDEXED_VALUE_TYPE_KEYWORD,
  );
  const removed = await transport.execute(namespaces.removeSearchAttributes, {
    ...target,
    attributes: Object.keys(attributes),
  });
  assert.equal(removed.outcome, 'accepted');
  await until(
    'removed namespace Search Attribute',
    customAttributes,
    (schema) => !Object.hasOwn(schema, 'FixtureAddedKeyword'),
  );

  const start = {
    ...target,
    taskQueue: `${namespace}-offline`,
    workflowType: 'probeWorkflow',
    workflowId: `${namespace}-delete-run`,
    reusePolicy: 'allow-duplicate' as const,
    arguments: { encoding: 'application' as const, values: ['exact delete'] },
  };
  const first = (
    await transport.execute(workflows.start, {
      ...start,
      requestId: randomUUID(),
    })
  ).execution;
  await transport.execute(workflows.terminate, {
    execution: first,
    reason: 'close before deletion',
  });
  const second = (
    await transport.execute(workflows.start, {
      ...start,
      requestId: randomUUID(),
    })
  ).execution;
  assert.notEqual(first.runId, second.runId);
  await assert.rejects(
    observer.execute(workflowControlOperations.delete, { execution: first }),
    forbidden,
  );
  assert.equal(
    (
      await transport.execute(workflowControlOperations.delete, {
        execution: first,
      })
    ).outcome,
    'accepted',
  );
  const missing = operationErrorMatches('NOT_FOUND');
  const checkMissing = (error: unknown) => {
    if (!missing(error)) throw error;
    return true;
  };
  await until(
    'deleted exact Workflow execution',
    (signal) =>
      transport
        .execute(workflows.describe, { selector: first }, { signal })
        .then(() => false, checkMissing),
    Boolean,
  );
  await assert.rejects(
    transport.execute(workflows.history, { execution: first }),
    missing,
  );
  assert.deepEqual(
    (await transport.execute(workflows.describe, { selector: second }))
      .execution,
    second,
  );
  await transport.execute(workflows.terminate, {
    execution: second,
    reason: 'finish owned fixture',
  });

  const deletion = { ...target, delay: { seconds: '0', nanos: 0 } };
  await assert.rejects(
    observer.execute(namespaces.delete, deletion),
    forbidden,
  );
  const deleted = await transport.execute(namespaces.delete, deletion);
  assert.equal(deleted.outcome, 'accepted');
  assert.ok(
    typeof deleted.observation.deletedNamespace === 'string' &&
      deleted.observation.deletedNamespace.length > 0,
  );
  await until(
    'deleted namespace name removed',
    (signal) =>
      transport
        .execute(namespaces.describe, target, { signal })
        .then(() => false, checkMissing),
    Boolean,
  );
  return {
    namespace,
    description,
    searchAttributeRoundTrip: true,
    deletedWorkflow: first,
    preservedWorkflow: second,
    deletedNamespace: deleted.observation.deletedNamespace,
  };
}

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
    | 'namespace-administration'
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
  const administrationNamespace = `${prefix}-administration`;
  const fixtureTransport = (administrator: boolean) => {
    const context = { connectionId, authorizationKey: randomUUID() };
    const handler = createHttpHandler({
      origin,
      executor,
      authenticate: () => ({
        principal: administrator ? 'fixture-operator' : 'fixture-observer',
        scope: context,
        authorize: ({ resource, operation }) => {
          if (
            'namespace' in resource &&
            ![namespace, handlerNamespace, administrationNamespace].includes(
              resource.namespace,
            )
          )
            return 'forbidden';
          if (
            !administrator &&
            (operation.id === namespaceOperations.list.descriptor.id ||
              (operation.behavior === 'command' &&
                (operation.family === 'nexus-endpoint' ||
                  ('namespace' in resource &&
                    resource.namespace === administrationNamespace))))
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
    const namespaceAdministration = () =>
      verifyNamespaceAdministration(
        transport,
        fixtureTransport(false),
        administrationNamespace,
      );
    if (options.scenario === 'namespace-administration')
      return { namespaceAdministration: await namespaceAdministration() };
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
    const health = await transport.execute(namespaceOperations.health, {});
    assert.equal(
      health.status,
      proto.grpc.health.v1.HealthCheckResponse.ServingStatus.SERVING,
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
      health,
      schedule: await schedules(),
      batch: await batch(),
      deployment,
      fairness: await fairness(),
      workerLifecycle: options.preview ? undefined : await workerLifecycle(),
      namespaceAdministration: await namespaceAdministration(),
      rules,
      nexus: await nexus(),
    };
  } finally {
    await close();
  }
}

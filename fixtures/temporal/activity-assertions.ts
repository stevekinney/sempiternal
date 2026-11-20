import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { activityInfo, CompleteAsyncError } from '@temporalio/activity';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import { activityOperations, batchOperations } from 'temporal-integration';
import type { OperationInput, WorkflowExecution } from 'temporal-integration';
import { createHttpTransport } from 'temporal-integration/http';
import {
  connectTemporal,
  createActivityOperations,
  createAdministrationOperations,
  createHttpHandler,
  createOperationExecutor,
} from 'temporal-integration/server';
import { operationErrorMatches } from './environment.ts';
import { verifyAttachedActivities } from './attached-activity-assertions.ts';
import { verifyStandaloneActivities } from './standalone-activity-assertions.ts';

export type RegisteredActivityTask = {
  execution: WorkflowExecution;
  activityId: string;
  attempt: number;
  taskToken: string;
};
export type ActivityTarget = OperationInput<
  typeof activityOperations.completeAttached
>['target'];

export async function verifyActivities(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  prefix: string;
  taskQueue: string;
  workflowBundle: WorkflowBundleWithSourceMap;
  standaloneOperatorsEnabled: boolean;
}) {
  const { environment, namespace, prefix, taskQueue, workflowBundle } = options;
  const connectionId = 'fixture';
  const registered = new Map<string, RegisteredActivityTask>();
  const principal = 'fixture-activity-owner';
  const scope = { connectionId, authorizationKey: randomUUID() };
  const unauthorizedScope = { connectionId, authorizationKey: randomUUID() };
  const { client, connection, close } = await connectTemporal({
    address: environment.address,
  });
  try {
    const configured = { connection, workflowService: client.workflowService };
    const installed = [
      ...createActivityOperations(configured, {
        identity: principal,
        authorizeActivityToken: (target, _, { request }) => {
          const grant = registered.get(target.taskToken);
          return (
            grant?.execution.namespace === target.namespace &&
            grant.execution.connectionId === request.scope.connectionId &&
            request.principal === principal &&
            request.scope.authorizationKey === scope.authorizationKey
          );
        },
      }),
      ...createAdministrationOperations(configured, { identity: principal }),
    ];
    const executor = createOperationExecutor(installed);
    const origin = 'http://localhost';
    const transportFor = (context: typeof scope, actor: string) => {
      const handler = createHttpHandler({
        origin,
        executor,
        authenticate: () => ({
          principal: actor,
          scope: context,
          authorize: ({ resource }) =>
            'namespace' in resource && resource.namespace === namespace
              ? 'allowed'
              : 'forbidden',
        }),
      });
      return createHttpTransport({
        endpoint: `${origin}/temporal`,
        context,
        headers: () => ({ origin }),
        fetch: (request, init) => handler(new Request(request, init)),
      });
    };
    const transport = transportFor(scope, principal);

    if (!options.standaloneOperatorsEnabled) {
      const { runId } = await transport.execute(activityOperations.start, {
        namespace,
        activityId: `${prefix}-operator-disabled`,
        activityType: 'echoActivity',
        taskQueue,
        requestId: randomUUID(),
        startToCloseTimeout: { seconds: '10', nanos: 0 },
        arguments: { encoding: 'application', values: ['ordinary-start'] },
      });
      const target = {
        namespace,
        runId,
        activityId: `${prefix}-operator-disabled`,
      };
      await assert.rejects(
        transport.execute(activityOperations.pause, {
          ...target,
          requestId: randomUUID(),
          reason: 'operator configuration probe',
        }),
        operationErrorMatches('DISABLED', 'rejected'),
      );
      await assert.rejects(
        transport.execute(batchOperations.start, {
          namespace,
          jobId: `${prefix}-activity-batch-disabled`,
          reason: 'batch configuration probe',
          action: 'terminate',
          maxOperationsPerSecond: 3,
          target: {
            type: 'exact-activities',
            executions: [
              { kind: 'activity-execution', connectionId, ...target },
            ],
          },
        }),
        operationErrorMatches('DISABLED', 'rejected'),
      );
      assert.equal(
        await environment.client.activity
          .getHandle(target.activityId, runId)
          .result(),
        'ordinary-start',
      );
      return { operatorsDisabled: target, batchDisabled: true };
    }

    const attachedQueue = `${prefix}-attached-external`;
    const deferredActivity = async () => {
      const info = activityInfo();
      assert.ok(info.workflowExecution);
      registered.set(info.base64TaskToken, {
        execution: {
          kind: 'workflow-execution',
          connectionId,
          namespace: info.namespace,
          ...info.workflowExecution,
        },
        activityId: info.activityId,
        attempt: info.attempt,
        taskToken: info.base64TaskToken,
      });
      throw new CompleteAsyncError();
    };
    const worker = await Worker.create({
      connection: environment.nativeConnection,
      namespace,
      taskQueue: attachedQueue,
      activities: { deferredActivity },
      workflowBundle,
    });
    const attached = await worker.runUntil(() =>
      verifyAttachedActivities({
        ...options,
        attachedQueue,
        transport,
        unauthorized: transportFor(unauthorizedScope, 'other-fixture-user'),
        registered,
        deferredActivity,
      }),
    );
    const standalone = await verifyStandaloneActivities({
      ...options,
      connectionId,
      transport,
    });
    return { attached, standalone };
  } finally {
    await close();
  }
}

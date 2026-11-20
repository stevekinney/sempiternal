import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import {
  namespaceOperations,
  wireRecordSchema,
  workflowOperations,
} from 'temporal-integration';
import { createHttpTransport } from 'temporal-integration/http';
import {
  createAdministrationOperations,
  createHttpHandler,
  createOperationExecutor,
  createWorkflowOperations,
} from 'temporal-integration/server';
import { operationErrorMatches, until } from './environment.ts';

export async function verifyArchival(
  client: Client,
  namespace: string,
  disabledNamespace: string,
) {
  const scope = { connectionId: 'fixture', authorizationKey: randomUUID() };
  const identity = 'archive-fixture';
  const origin = 'http://localhost';
  const executor = createOperationExecutor([
    ...createWorkflowOperations(client, { identity }),
    ...createAdministrationOperations(client, { identity }),
  ]);
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal: identity,
      scope,
      authorize: ({ resource }) =>
        'namespace' in resource &&
        [namespace, disabledNamespace].includes(resource.namespace)
          ? 'allowed'
          : 'forbidden',
    }),
  });
  const transport = createHttpTransport({
    endpoint: `${origin}/temporal`,
    context: scope,
    headers: () => ({ origin }),
    fetch: (request, init) => handler(new Request(request, init)),
  });

  const namespaces = namespaceOperations;
  const workflows = workflowOperations;
  const { ArchivalState, EventType } = proto.temporal.api.enums.v1;
  const description = 'Owned History and Visibility archive fixture';
  assert.equal(
    (
      await transport.execute(namespaces.register, {
        namespace,
        description,
        retention: { seconds: '2', nanos: 0 },
        historyArchival: {
          state: 'enabled',
          uri: 'file:///tmp/fixture-history',
        },
      })
    ).outcome,
    'accepted',
  );
  assert.equal(
    (
      await transport.execute(namespaces.update, {
        namespace,
        description,
        visibilityArchival: {
          state: 'enabled',
          uri: 'file:///tmp/fixture-visibility',
        },
      })
    ).outcome,
    'accepted',
  );
  const configuration = wireRecordSchema.parse(
    (await transport.execute(namespaces.describe, { namespace })).config,
  );
  assert.equal(
    configuration.historyArchivalState,
    ArchivalState.ARCHIVAL_STATE_ENABLED,
  );
  assert.equal(
    configuration.visibilityArchivalState,
    ArchivalState.ARCHIVAL_STATE_ENABLED,
  );
  await assert.rejects(
    transport.execute(namespaces.archivedExecutions, {
      namespace: disabledNamespace,
    }),
    operationErrorMatches('DISABLED', 'rejected'),
  );

  const { execution } = await transport.execute(workflows.start, {
    namespace,
    workflowId: `${namespace}-workflow`,
    workflowType: 'probeWorkflow',
    taskQueue: `${namespace}-offline`,
    requestId: randomUUID(),
    arguments: { encoding: 'application', values: ['archival'] },
  });
  const primary = await transport.execute(workflows.history, { execution });
  assert.equal(primary.source, 'history');
  assert.ok(primary.entries.length > 0);
  assert.equal(
    (
      await transport.execute(workflows.terminate, {
        execution,
        reason: 'verify archive after retention',
      })
    ).outcome,
    'accepted',
  );
  const history = await until(
    'the exact Workflow history is retrieved from the file archive',
    (signal) =>
      transport.execute(
        workflows.history,
        { execution, source: 'allow-archive' },
        { signal },
      ),
    (result) => result.source === 'archival',
  );
  assert.deepEqual(history.execution, execution);
  assert.equal(history.entries[0]?.eventId, primary.entries[0]?.eventId);
  assert.equal(
    history.entries.at(-1)?.eventType,
    EventType.EVENT_TYPE_WORKFLOW_EXECUTION_TERMINATED,
  );
  await assert.rejects(
    transport.execute(workflows.history, { execution }),
    operationErrorMatches('NOT_FOUND'),
  );
  const archived = await until(
    'the exact Workflow is searchable in archived Visibility',
    (signal) =>
      transport.execute(
        namespaces.archivedExecutions,
        {
          namespace,
          query: `WorkflowId = "${execution.workflowId}"`,
          pageSize: 10,
        },
        { signal },
      ),
    (result) =>
      result.entries.some(
        (entry) =>
          wireRecordSchema.parse(entry.execution).runId === execution.runId,
      ),
  );
  assert.equal(archived.observation.source, 'archival');
  assert.equal(archived.entries.length, 1);
  return {
    execution,
    historySource: history.source,
    visibilitySource: archived.observation.source,
  };
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import {
  namespaceOperations,
  TemporalOperationError,
  workflowOperations,
} from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  createAdministrationOperations,
  createHttpHandler,
  createOperationExecutor,
  createWorkflowOperations,
} from 'sempiternal-web/server';
import { operationErrorMatches, until } from './environment.ts';

export async function verifyArchival(
  client: Client,
  namespace: string,
  disabledNamespace: string,
  archive: { history: string; visibility: string },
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
  const { EventType } = proto.temporal.api.enums.v1;
  const description = 'Owned History and Visibility archive fixture';
  assert.equal(
    (
      await transport.execute(namespaces.register, {
        namespace,
        description,
        retention: { seconds: '2', nanos: 0 },
        historyArchival: {
          state: 'enabled',
          uri: archive.history,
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
          uri: archive.visibility,
        },
      })
    ).outcome,
    'accepted',
  );
  const configuration = await transport.execute(namespaces.describe, {
    namespace,
  });
  assert.equal(configuration.historyArchival.state, 'enabled');
  assert.equal(configuration.visibilityArchival.state, 'enabled');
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
      transport
        .execute(
          workflows.history,
          { execution, source: 'allow-archive' },
          { signal },
        )
        .catch((error: unknown) => {
          // Between retention deleting the run and the archive becoming readable,
          // Temporal reports the history as not found; keep polling.
          if (
            error instanceof TemporalOperationError &&
            error.detail.code === 'NOT_FOUND'
          )
            return undefined;
          throw error;
        }),
    (result) => result?.source === 'archival',
  );
  assert.ok(history);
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
      result.entries.some((entry) => entry.execution.runId === execution.runId),
  );
  assert.equal(archived.observation.source, 'archival');
  assert.equal(archived.entries.length, 1);
  return {
    execution,
    historySource: history.source,
    visibilitySource: archived.observation.source,
  };
}

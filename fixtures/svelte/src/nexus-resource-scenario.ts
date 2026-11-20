import {
  createAttachedNexusResource,
  createNexusEndpointResource,
  createStandaloneNexusResource,
} from 'temporal-svelte';
import type {
  ConnectionContext,
  TemporalOperationError,
  WorkflowExecution,
} from 'temporal-gateway';
import { createFakeTransport } from 'temporal-gateway/testing';

export async function nexusIdentitiesAndScope(
  execution: WorkflowExecution,
  context: ConnectionContext,
  check: (condition: unknown, message: string) => void,
  failure: (operation: string, code: 'FORBIDDEN') => TemporalOperationError,
  reject: (operation: Promise<void>, code: 'FORBIDDEN') => Promise<void>,
) {
  const permitted = createFakeTransport(context, ({ operation }) =>
    operation === 'attached-nexus.describe'
      ? { historyIncomplete: false, events: [] }
      : operation === 'standalone-nexus.describe'
        ? {
            runId: execution.runId,
            info: {
              status: 'unspecified',
              statusCode: 0,
              state: 'unspecified',
              stateCode: 0,
              links: [],
              observation: {},
            },
            completionCallbacks: [],
          }
        : {
            endpoint: {
              id: 'registry-id',
              version: '1',
              name: 'fixture',
              target: {
                type: 'worker',
                namespace: 'handler',
                taskQueue: 'fixture',
              },
            },
            observation: {},
          },
  );
  const changedSession = createFakeTransport(
    { ...context, authorizationKey: 'second' },
    ({ operation }) => {
      if (operation === 'nexus-endpoint.describe')
        throw failure(operation, 'FORBIDDEN');
      return { historyIncomplete: true, events: [] };
    },
  );
  let transport = permitted;
  const endpointTarget = { endpointId: 'registry-id' };
  const attachedTarget = { execution, scheduledEventId: '9007199254740993' };
  const standaloneTarget = {
    namespace: 'handler',
    operationId: 'standalone-id',
    runId: execution.runId,
  };
  const endpoint = createNexusEndpointResource({
    transport: () => transport,
    readTarget: () => endpointTarget,
  });
  const attached = createAttachedNexusResource({
    transport: () => transport,
    readTarget: () => attachedTarget,
  });
  const standalone = createStandaloneNexusResource({
    transport: () => transport,
    readTarget: () => standaloneTarget,
  });
  const resources = [endpoint, attached, standalone];
  try {
    check(!permitted.calls.length, 'Construction started a Nexus read');
    await Promise.all(resources.map((resource) => resource.refresh()));
    const expected = [
      ['nexus-endpoint.describe', endpointTarget],
      ['attached-nexus.describe', attachedTarget],
      [
        'standalone-nexus.describe',
        { ...standaloneTarget, includeOutcome: true },
      ],
    ];
    check(
      JSON.stringify(
        permitted.calls.map(({ operation, input }) => [operation, input]),
      ) === JSON.stringify(expected),
      'Nexus reads mixed endpoint, exact caller event, or standalone identities',
    );
    check(
      endpoint.result?.data.endpoint.id === 'registry-id' &&
        attached.result?.data.historyIncomplete === false &&
        standalone.result?.data.runId === execution.runId,
      'A Nexus resource did not expose its own observation',
    );
    transport = changedSession;
    check(
      resources.every((resource) => resource.result === undefined),
      'Nexus resources exposed data from the previous authorization scope',
    );
    await Promise.all([
      reject(endpoint.refresh(), 'FORBIDDEN'),
      attached.refresh(),
    ]);
    check(
      endpoint.initialError?.code === 'FORBIDDEN' &&
        attached.result?.data.historyIncomplete === true,
      'A denied endpoint read interfered with the authorized attached operation',
    );
  } finally {
    for (const resource of resources) resource.dispose();
  }
}

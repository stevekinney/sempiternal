import { TemporalOperationError, workflowOperations } from 'temporal-gateway';
import type { OperationError } from 'temporal-gateway';
import {
  createOperationExecutor,
  installOperation,
} from 'temporal-gateway/server';
import type { RequestContext } from 'temporal-gateway/server';
import type { Cookies } from '@sveltejs/kit';

export const liveFixtureRuns = new Map<
  string,
  { starts: string[]; closes: string[] }
>();

// Exercise adapter serialization with deterministic domain failures.
const searchFaults = new Map<string, Omit<OperationError, 'operationId'>>([
  [
    'invalid-input',
    {
      code: 'INVALID_INPUT',
      message: 'Fixture filter rejected.',
      outcome: 'not-dispatched',
      retry: 'do-not-retry',
    },
  ],
  [
    'conflict',
    {
      code: 'CONFLICT',
      message: 'Fixture version conflict.',
      outcome: 'rejected',
      retry: 'do-not-retry',
      details: { version: 'current' },
    },
  ],
  [
    'codec',
    {
      code: 'CODEC',
      message: 'Fixture codec failure.',
      outcome: 'not-dispatched',
      retry: 'do-not-retry',
    },
  ],
  [
    'unknown-outcome',
    {
      code: 'UNKNOWN_OUTCOME',
      message: 'Fixture operation outcome unknown.',
      outcome: 'unknown',
      retry: 'reconcile-first',
      correlation: { requestId: 'fixture-reconcile' },
    },
  ],
]);

export function fixtureSession(cookies: Cookies): RequestContext {
  const user = cookies.get('fixture-user') === 'second' ? 'second' : 'first';
  return {
    principal: user,
    scope: { connectionId: 'fixture', authorizationKey: `test-${user}` },
    authorize: ({ resource }) =>
      'namespace' in resource && resource.namespace === 'fixture'
        ? 'allowed'
        : 'forbidden',
  };
}

export function fixtureSearchFailure(
  fault: string | undefined,
  operationId: string,
) {
  const failure = fault && searchFaults.get(fault);
  return failure ? { ...failure, operationId } : undefined;
}

export const executor = createOperationExecutor([
  installOperation(
    workflowOperations.search,
    async ({ criteria, cursor }, { request }) => {
      const failure = fixtureSearchFailure(
        criteria.query,
        workflowOperations.search.descriptor.id,
      );
      if (failure) throw new TemporalOperationError(failure);
      return {
        entries: [
          {
            execution: {
              kind: 'workflow-execution' as const,
              connectionId: request.scope.connectionId,
              namespace: criteria.namespace,
              workflowId: `${request.principal}:${criteria.query || 'seed'}${cursor ? ':next' : ''}`,
              runId: cursor
                ? '737add34-1e68-4b7d-bf8c-97f0eecf9040'
                : '78caa35c-2265-4b78-bccf-b3bfaac620cc',
            },
            status: 'running' as const,
            statusCode: 1,
            observation: {},
          },
        ],
        cursor: cursor ? undefined : 'AA==',
      };
    },
  ),
]);

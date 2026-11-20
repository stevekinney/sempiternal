import { workflowOperations } from 'temporal-integration';
import {
  createOperationExecutor,
  installOperation,
} from 'temporal-integration/server';
import type { RequestContext } from 'temporal-integration/server';
import type { Cookies } from '@sveltejs/kit';

export const liveFixtureRuns = new Map<
  string,
  { starts: string[]; closes: string[] }
>();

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

export const executor = createOperationExecutor([
  installOperation(
    workflowOperations.search,
    async ({ criteria, cursor }, { request }) => ({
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
          observation: {},
        },
      ],
      cursor: cursor ? undefined : 'AA==',
    }),
  ),
]);

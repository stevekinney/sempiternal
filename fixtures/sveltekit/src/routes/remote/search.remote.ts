import { getRequestEvent, query } from '$app/server';
import {
  visibilityCriteriaSchema,
  workflowOperations,
} from 'temporal-integration';
import { z } from 'zod';
import { executor, fixtureSession } from '#lib/fixture.server.js';

export const searchWorkflows = query(
  z.strictObject({
    criteria: visibilityCriteriaSchema,
    scopeKey: z.string().max(24),
  }),
  async ({ criteria, scopeKey }) => {
    const { cookies } = getRequestEvent();
    const request = fixtureSession(cookies);
    const fault = cookies.get('fixture-search-fault');
    const effectiveCriteria =
      fault === 'forbidden'
        ? { ...criteria, namespace: 'outside' }
        : fault
          ? { ...criteria, query: fault }
          : criteria;
    return executor.execute(
      workflowOperations.search.descriptor.id,
      { criteria: effectiveCriteria },
      { connectionId: request.scope.connectionId, authorizationKey: scopeKey },
      request,
    );
  },
);

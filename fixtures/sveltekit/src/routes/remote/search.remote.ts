import { getRequestEvent, query } from '$app/server';
import { error } from '@sveltejs/kit';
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
    if (request.scope.authorizationKey !== scopeKey)
      error(403, 'Remote query scope denied');
    return executor.execute(
      workflowOperations.search.descriptor.id,
      { criteria },
      request.scope,
      request,
    );
  },
);

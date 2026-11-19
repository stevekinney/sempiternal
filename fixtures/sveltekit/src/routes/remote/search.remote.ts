import { getRequestEvent, query } from '$app/server';
import { workflowOperations } from 'temporal-web-core';
import { executor, fixtureSession } from '#lib/fixture.server.js';

export const searchWorkflows = query(
  workflowOperations.search.input,
  async (input) => {
    const { cookies } = getRequestEvent();
    const request = fixtureSession(cookies);
    return executor.execute(
      workflowOperations.search.descriptor.id,
      input,
      request.scope,
      request,
    );
  },
);

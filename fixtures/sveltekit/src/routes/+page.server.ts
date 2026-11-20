import type { Actions, PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { toTemporalActionResult } from 'temporal-svelte/kit/server';
import { readVisibilityCriteria } from 'temporal-svelte/kit';
import { workflowSearchKey } from 'temporal-svelte';
import { workflowOperations } from 'temporal-integration';
import { executor, fixtureSession } from '#lib/fixture.server.js';

export const load: PageServerLoad = async ({ cookies, depends, url }) => {
  const request = fixtureSession(cookies);
  const criteria = readVisibilityCriteria(url, 'fixture');
  depends('temporal:search');
  const operation = workflowOperations.search;
  const answer = await executor.execute(
    operation.descriptor.id,
    { criteria },
    request.scope,
    request,
  );
  if (!answer.ok) error(403, answer.error.message);
  const snapshot = {
    data: { ...operation.output.parse(answer.data), criteria },
    key: workflowSearchKey(criteria, request.scope),
    receivedAt: Date.now(),
  };
  return { scope: request.scope, snapshot, criteria };
};

export const actions: Actions = {
  inspect: async ({ cookies, request }) => {
    const context = fixtureSession(cookies);
    const input = await request.formData();
    return toTemporalActionResult(
      await executor.execute(
        workflowOperations.search.descriptor.id,
        {
          criteria: {
            namespace: input.get('namespace'),
            query: input.get('query') ?? '',
          },
        },
        context.scope,
        context,
      ),
    );
  },
};

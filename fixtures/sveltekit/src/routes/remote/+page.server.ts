import { randomUUID } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { operationErrorStatus, workflowOperations } from 'temporal-integration';
import type { PageServerLoad } from './$types';
import { fixtureSession, liveFixtureRuns } from '#lib/fixture.server.js';
import { observeFixture } from './live.remote.js';
import { searchWorkflows } from './search.remote.js';

export const load: PageServerLoad = async ({ cookies }) => {
  const { scope } = fixtureSession(cookies);
  const fixtureId = randomUUID();
  liveFixtureRuns.set(fixtureId, { starts: [], closes: [] });
  const input = {
    fixtureId,
    criteria: { namespace: 'fixture', query: 'events' },
    scopeKey: scope.authorizationKey,
  };
  const finiteCriteria = { namespace: 'fixture', query: 'remote' };
  const [window, finite] = await Promise.all([
    observeFixture({
      ...input,
      resume: { offset: 0, windowId: 'seed', expiresAt: Date.now() + 2_500 },
    }),
    searchWorkflows({
      criteria: finiteCriteria,
      scopeKey: scope.authorizationKey,
    }),
  ]);
  if (!finite.ok)
    error(operationErrorStatus(finite.error), finite.error.message);
  if ('ok' in window)
    error(operationErrorStatus(window.error), window.error.message);
  return {
    liveInput: input,
    liveSeed: { data: window, receivedAt: Date.now() },
    finiteCriteria,
    finiteScope: scope.authorizationKey,
    finiteSeed: {
      key: JSON.stringify(finiteCriteria),
      data: workflowOperations.search.output.parse(finite.data),
      receivedAt: Date.now(),
    },
  };
};

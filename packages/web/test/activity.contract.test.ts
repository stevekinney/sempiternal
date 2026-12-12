import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createActivityOperations,
  type TemporalConnection,
} from '../src/server/index.js';

test('a token completion requires an explicit host token grant before SDK dispatch', async () => {
  let dispatched = 0;
  const connection = {
    withAbortSignal: (_signal: AbortSignal, call: () => unknown) => call(),
    withDeadline: (_deadline: number, call: () => unknown) => call(),
  } as TemporalConnection['connection'];
  const workflowService = {
    respondActivityTaskCompleted: () => {
      dispatched++;
      return {};
    },
  } as unknown as TemporalConnection['workflowService'];
  const operations = createActivityOperations(
    { connection, workflowService },
    {
      identity: 'test',
    },
  );
  const complete = operations.find(
    ({ descriptor }) => descriptor.id === 'attached-activity.complete',
  );
  assert.ok(complete);
  const result = await complete.invoke(
    {
      target: { addressing: 'token', namespace: 'owned', taskToken: 'AQ==' },
      result: { encoding: 'application', values: [] },
    },
    {
      principal: 'guest',
      scope: { connectionId: 'fixture', authorizationKey: 'session' },
      authorize: () => 'allowed',
    },
  );
  assert.equal(dispatched, 0);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'FORBIDDEN');
    assert.equal(result.error.outcome, 'not-dispatched');
  }
});

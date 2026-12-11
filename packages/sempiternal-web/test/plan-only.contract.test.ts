import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workflowOperations } from '../src/index.js';
import {
  createOperationExecutorWithReviewedDispatch,
  installOperation,
} from '../src/server/execute.js';
import type { RequestContext } from '../src/server/authorization.js';

const scope = { connectionId: 'local', authorizationKey: 'plan-only-test' };
const input = {
  execution: {
    kind: 'workflow-execution' as const,
    connectionId: scope.connectionId,
    namespace: 'default',
    workflowId: 'workflow',
    runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
  },
  requestId: 'request-id',
  name: 'finish',
  arguments: { encoding: 'application' as const, values: [] },
};
const request: RequestContext = {
  principal: 'operator',
  scope,
  authorize: () => 'allowed',
};

test('plan-only execution denies direct commands but permits verified dispatch', async () => {
  let dispatches = 0;
  const { executor, executeReviewed } =
    createOperationExecutorWithReviewedDispatch(
      [
        installOperation(workflowOperations.signal, async (_, context) => {
          context.markDispatched();
          dispatches++;
          return { outcome: 'accepted' as const, observation: {} };
        }),
      ],
      { planOnly: [workflowOperations.signal.descriptor.id] },
    );

  const direct = await executor.execute(
    workflowOperations.signal.descriptor.id,
    input,
    scope,
    request,
  );
  assert.equal(direct.ok, false);
  if (!direct.ok) assert.equal(direct.error.code, 'FORBIDDEN');
  assert.equal(dispatches, 0);

  const denied = await executeReviewed(
    workflowOperations.signal.descriptor.id,
    input,
    scope,
    {
      ...request,
      authorize: () => 'forbidden',
    },
  );
  assert.equal(denied.ok, false);
  assert.equal(dispatches, 0);

  const reviewed = await executeReviewed(
    workflowOperations.signal.descriptor.id,
    input,
    scope,
    request,
  );
  assert.equal(reviewed.ok, true);
  assert.equal(dispatches, 1);
});

test('plan-only policy rejects unknown operation IDs during executor creation', () => {
  assert.throws(
    () =>
      createOperationExecutorWithReviewedDispatch([], {
        planOnly: ['workflow.signal'],
      }),
    /Unknown plan-only operation ID/,
  );
});

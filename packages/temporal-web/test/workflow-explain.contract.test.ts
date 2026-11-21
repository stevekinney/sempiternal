import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectHistoryEvent } from '../src/history-events.js';
import {
  createOperationExecutor,
  installOperation,
} from '../src/server/execute.js';
import { installWorkflowExplain } from '../src/server/workflow-explain.js';
import { workflowExplainOperation } from '../src/workflow-explain.js';
import { workflowOperations } from '../src/workflow.js';
import type { HistoryPage, WorkflowDescription } from '../src/workflow.js';
import type { WorkflowExecution } from '../src/references.js';

const execution: WorkflowExecution = {
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'default',
  workflowId: 'explain-test',
  runId: 'e6421333-fdad-4afc-8d04-ddde52541f56',
};
const scope = {
  connectionId: execution.connectionId,
  authorizationKey: 'test',
};
const started = inspectHistoryEvent({
  eventId: '1',
  eventType: 1,
  workflowExecutionStartedEventAttributes: {},
});
const pendingTimer = inspectHistoryEvent({
  eventId: '2',
  eventType: 17,
  timerStartedEventAttributes: { timerId: 'deadline' },
});

test('a partial History sample cannot establish that a timer is still pending', async () => {
  let pages = 0;
  let complete = false;
  const executor = createOperationExecutor([
    installWorkflowExplain((...arguments_) => executor.execute(...arguments_)),
    installOperation(
      workflowOperations.describe,
      async (): Promise<WorkflowDescription> => ({
        execution,
        status: 'running',
        statusCode: 1,
        versioningOverride: { type: 'none' },
        observation: {},
      }),
    ),
    installOperation(
      workflowOperations.history,
      async (): Promise<HistoryPage> => {
        pages++;
        return {
          execution,
          source: 'history',
          entries: pages === 1 ? [started, pendingTimer] : [],
          ...(complete ? {} : { cursor: btoa(String(pages)) }),
        };
      },
    ),
  ]);
  const explain = async () => {
    const result = await executor.execute(
      workflowExplainOperation.descriptor.id,
      { execution },
      scope,
      { scope, principal: 'test-user', authorize: () => 'allowed' },
    );
    assert.equal(result.ok, true);
    return workflowExplainOperation.output.parse(result.data);
  };

  const partial = await explain();
  assert.equal(pages, 4);
  assert.equal(partial.history.state, 'partial');
  assert.equal(partial.history.reason, 'limit');
  assert.equal(partial.blocking.state, 'unknown');
  assert.equal(partial.events.at(-1)?.eventId, '2');

  pages = 0;
  complete = true;
  const full = await explain();
  assert.equal(full.history.state, 'complete');
  assert.deepEqual(full.blocking, {
    state: 'observed-pending-work',
    work: [
      {
        kind: 'timer',
        source: 'history',
        id: 'deadline',
        state: 'waiting-to-fire',
        eventId: '2',
      },
    ],
  });
});

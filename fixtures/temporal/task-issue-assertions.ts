import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { bundleWorkflowCode, Runtime, Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  observedTaskIssues,
  taskIssuePreset,
  workflowOperations,
} from 'temporal-integration';
import { until } from './environment.ts';
import { fixtureTransport } from './workflow-assertions.ts';

const { EventType, WorkflowExecutionStatus } = proto.temporal.api.enums.v1;

export async function verifyTaskIssues(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  prefix: string;
  taskQueue: string;
  workflowBundle: WorkflowBundleWithSourceMap;
}) {
  const { environment, namespace, prefix, taskQueue, workflowBundle } = options;
  const failedTaskQueue = `${prefix}-task-issues`;
  const workflowId = `${prefix}-task-issues-open`;
  const terminalWorkflowId = `${prefix}-task-issues-terminal`;
  const transport = fixtureTransport(environment.client, namespace);
  const operations = workflowOperations;
  const { execution } = await transport.execute(operations.start, {
    namespace,
    workflowType: 'probeWorkflow',
    workflowId,
    taskQueue: failedTaskQueue,
    requestId: workflowId,
    executionTimeout: { seconds: '60', nanos: 0 },
    arguments: { encoding: 'application', values: ['recovered'] },
  });
  const terminal = await environment.client.workflow.start('failureWorkflow', {
    taskQueue,
    workflowId: terminalWorkflowId,
  });
  await assert.rejects(terminal.result());
  await until(
    'terminal Workflow is indexed as Failed',
    (signal) =>
      transport.execute(
        operations.search,
        {
          criteria: {
            namespace,
            query: `WorkflowId = "${terminalWorkflowId}"`,
          },
        },
        { signal },
      ),
    ({ entries }) =>
      entries.some(
        (entry) =>
          entry.execution.runId === terminal.firstExecutionRunId &&
          entry.status ===
            WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_FAILED,
      ),
  );
  const preset = taskIssuePreset(namespace);
  const search = (signal: AbortSignal) =>
    transport.execute(
      operations.search,
      {
        criteria: {
          ...preset.criteria,
          query: `${preset.criteria.query} AND WorkflowId IN ("${workflowId}", "${terminalWorkflowId}")`,
        },
        pageSize: 10,
      },
      { signal },
    );
  const workerSettings = {
    connection: environment.nativeConnection,
    namespace,
    taskQueue: failedTaskQueue,
  };
  const failingWorker = await Worker.create({
    ...workerSettings,
    workflowBundle: await bundleWorkflowCode({
      workflowsPath: fileURLToPath(
        new URL('./task-issue-workflows.ts', import.meta.url),
      ),
      logger: Runtime.instance().logger,
    }),
  });
  const issue = await failingWorker.runUntil(async () => {
    const { entries } = await until(
      'task issue becomes visible',
      search,
      (result) =>
        result.entries.some(
          (entry) => entry.execution.runId === execution.runId,
        ),
    );
    assert.equal(entries.length, 1);
    const [entry] = entries;
    assert.ok(entry);
    assert.deepEqual(entry.execution, execution);
    assert.equal(
      entry.status,
      WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_RUNNING,
    );
    const issue = observedTaskIssues(entry.observation, execution, Date.now());
    assert.equal(issue.evidence.origin, 'visibility');
    assert.equal(issue.category, 'WorkflowTaskFailed');
    assert.match(issue.cause ?? '', /^WorkflowTaskFailedCause/);
    assert.ok(issue.reported);
    const history = await transport.execute(operations.history, { execution });
    assert.ok(
      history.entries.some(
        (entry) =>
          entry.eventType === EventType.EVENT_TYPE_WORKFLOW_TASK_FAILED,
      ),
    );
    assert.ok(
      history.entries.every(
        (entry) =>
          entry.eventType !== EventType.EVENT_TYPE_WORKFLOW_EXECUTION_FAILED,
      ),
    );
    return { category: issue.category, cause: issue.cause };
  });
  const repairedWorker = await Worker.create({
    ...workerSettings,
    workflowBundle,
  });
  await repairedWorker.runUntil(async () => {
    await until(
      'the recovered Workflow leaves Task Issues',
      search,
      ({ entries }) => entries.length === 0,
    );
    const observation = await transport.execute(operations.describe, {
      selector: execution,
    });
    assert.deepEqual(observation.execution, execution);
    assert.equal(
      observation.status,
      WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_RUNNING,
    );
    const handle = environment.client.workflow.getHandle(
      execution.workflowId,
      execution.runId,
    );
    assert.equal(await handle.query('probeState'), 'recovered');
    await handle.signal('finishProbe', 'complete');
    assert.equal(await handle.result(), 'complete');
  });
  return {
    execution,
    issue,
    cleared: true,
    terminalRunId: terminal.firstExecutionRunId,
  };
}

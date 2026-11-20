import assert from 'node:assert/strict';
import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import { batchOperations, workflowOperations } from 'temporal-gateway';
import type { OperationTransport, WorkflowExecution } from 'temporal-gateway';
import { until } from './environment.ts';
import type { probeWorkflow } from './workflows.ts';

const { BatchOperationState, WorkflowExecutionStatus } =
  proto.temporal.api.enums.v1;

export async function verifyBatchOperations({
  client,
  transport,
  namespace,
  prefix,
}: {
  client: Client;
  transport: OperationTransport;
  namespace: string;
  prefix: string;
}) {
  const describe = (jobId: string, signal: AbortSignal) =>
    transport.execute(
      batchOperations.describe,
      { namespace, jobId },
      { signal },
    );
  const zeroJobId = `${prefix}-batch-zero`;
  const zero = await transport.execute(batchOperations.start, {
    namespace,
    jobId: zeroJobId,
    reason: 'owned zero-target fixture',
    action: 'terminate',
    target: { type: 'query', query: `WorkflowId = "${prefix}-absent"` },
    maxOperationsPerSecond: 1,
  });
  assert.equal(zero.outcome, 'accepted');
  const empty = await until(
    'zero-target batch',
    (signal) => describe(zeroJobId, signal),
    (job) => job.state === BatchOperationState.BATCH_OPERATION_STATE_COMPLETED,
  );
  assert.equal(empty.totalOperationCount, '0');
  assert.equal(empty.completeOperationCount, '0');
  assert.deepEqual(empty.target, {
    type: 'query',
    query: `WorkflowId = "${prefix}-absent"`,
  });

  const targets = await Promise.all(
    Array.from({ length: 8 }, async (_, index): Promise<WorkflowExecution> => {
      const workflowId = `${prefix}-batch-target-${index}`;
      const handle = await client.workflow.start<typeof probeWorkflow>(
        'probeWorkflow',
        {
          workflowId,
          taskQueue: `${prefix}-batch-offline`,
          args: ['batch target'],
          workflowExecutionTimeout: '90s',
        },
      );
      return {
        kind: 'workflow-execution',
        connectionId: transport.context.connectionId,
        namespace,
        workflowId,
        runId: handle.firstExecutionRunId,
      };
    }),
  );
  const statuses = (signal: AbortSignal) =>
    Promise.all(
      targets.map(async (execution) => {
        const result = await transport.execute(
          workflowOperations.describe,
          { selector: execution },
          { signal },
        );
        assert.deepEqual(result.execution, execution);
        return result.status;
      }),
    );
  const isRunning = (status: number | undefined) =>
    status === WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_RUNNING;
  const isTerminated = (status: number | undefined) =>
    status === WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_TERMINATED;
  assert.ok((await statuses(AbortSignal.timeout(10_000))).every(isRunning));
  const jobId = `${prefix}-batch-stop`;
  const start = await transport.execute(batchOperations.start, {
    namespace,
    jobId,
    reason: 'owned bounded batch fixture',
    action: 'terminate',
    target: { type: 'exact', executions: targets },
    maxOperationsPerSecond: 1,
  });
  assert.equal(start.outcome, 'accepted');
  const partial = await until(
    'the first batch target termination',
    statuses,
    (targets) => targets.some(isTerminated),
  );
  assert.ok(
    partial.some(isRunning),
    'The batch completed all targets before stop',
  );
  const running = await describe(jobId, AbortSignal.timeout(10_000));
  assert.equal(
    running.state,
    BatchOperationState.BATCH_OPERATION_STATE_RUNNING,
  );
  assert.ok(running.target.type === 'exact');
  assert.equal(running.target.executions.length, targets.length);
  const stop = await transport.execute(batchOperations.stop, {
    namespace,
    jobId,
    reason: 'stop the owned batch fixture',
  });
  assert.equal(stop.outcome, 'accepted');
  const stopped = await until(
    'terminal stopped batch job',
    (signal) => describe(jobId, signal),
    (job) => job.state === BatchOperationState.BATCH_OPERATION_STATE_FAILED,
  );
  const observed = await statuses(AbortSignal.timeout(10_000));
  assert.ok(
    observed.every((status) => isRunning(status) || isTerminated(status)),
  );
  assert.ok(observed.some(isRunning) && observed.some(isTerminated));
  const listed = await until(
    'stopped batch in job listing',
    async (signal) =>
      (
        await transport.execute(
          batchOperations.list,
          { namespace, pageSize: 10 },
          { signal },
        )
      ).entries,
    (entries) => entries.some((entry) => entry.jobId === jobId),
  );
  return {
    zeroJobId,
    jobId,
    acknowledgement: stop.outcome,
    stopped,
    listed: listed.find((entry) => entry.jobId === jobId),
    targets: targets.map((execution, index) => ({
      execution,
      status: observed[index],
    })),
  };
}

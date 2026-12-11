import assert from 'node:assert/strict';
import type { Client } from '@temporalio/client';
import {
  batchOperations,
  operationPlanOperations,
  workflowOperations,
} from 'sempiternal-web';
import type { OperationTransport, WorkflowExecution } from 'sempiternal-web';
import { until } from './environment.ts';
import type { probeWorkflow } from './workflows.ts';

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
    (job) => job.state === 'completed',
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
  const isRunning = (status: string) => status === 'running';
  const isTerminated = (status: string) => status === 'terminated';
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
  assert.equal(running.state, 'running');
  assert.ok(running.target.type === 'exact');
  assert.deepEqual(
    running.target.executions.map(({ type, businessId, runId }) => [
      type,
      businessId,
      runId,
    ]),
    targets.map(({ workflowId, runId }) => ['workflow', workflowId, runId]),
  );
  const plan = await transport.execute(operationPlanOperations.prepare, {
    request: {
      operation: 'batch.stop',
      input: { namespace, jobId, reason: 'stop the owned batch fixture' },
    },
  });
  const stop = await transport.execute(operationPlanOperations.apply, {
    plan,
    confirm: plan.digest,
  });
  assert.equal(stop.outcome, 'accepted');
  const stopped = await until(
    'terminal stopped batch job',
    (signal) => describe(jobId, signal),
    (job) => job.state === 'failed',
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

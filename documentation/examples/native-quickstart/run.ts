import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { activityInfo } from '@temporalio/activity';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { TemporalOperationError, workflowOperations } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  createHttpHandler,
  createNativeSemanticProducer,
  createTemporalOperator,
  nativeSemanticActivityIdentity,
} from 'sempiternal-web/server';
import { startTemporalServer } from 'sempiternal-web/testing/server';
import type { approvalWorkflow } from './workflow.ts';

const namespace = 'quickstart';
const taskQueue = 'quickstart-approval';
const origin = 'http://localhost';

await using server = await startTemporalServer([namespace], { port: 0 });
const connection = await Connection.connect({ address: server.address });
try {
  const workerConnection = await NativeConnection.connect({
    address: server.address,
  });
  try {
    const client = new Client({ connection, namespace });
    const observations: string[] = [];
    const producer = createNativeSemanticProducer({
      capture: 'metadata',
      accept(event) {
        const execution = event.identity.execution;
        if (!execution) return false;
        observations.push(execution.reference.runId);
        return true;
      },
    });

    async function report() {
      const identity = nativeSemanticActivityIdentity(
        'quickstart',
        activityInfo(),
      );
      if (identity?.attempt) {
        producer.observe({
          kind: 'tool',
          identity,
          observationId: identity.attempt.id,
          observation: { name: 'report', outcome: 'succeeded' },
        });
      }
    }

    const createWorker = () =>
      Worker.create({
        connection: workerConnection,
        namespace,
        taskQueue,
        workflowsPath: fileURLToPath(new URL('./workflow.ts', import.meta.url)),
        activities: { report },
      });

    // A local host policy for the example. A real gateway authenticates the
    // caller and derives these grants from its trusted session.
    const { executor } = createTemporalOperator(client, {
      identity: 'quickstart',
    });
    function transportFor(allowed: readonly string[]) {
      const scope = {
        connectionId: 'quickstart',
        authorizationKey: randomUUID(),
      };
      const handler = createHttpHandler({
        origin,
        executor,
        authenticate: () => ({
          principal: 'quickstart-operator',
          scope,
          authorize: ({ resource, operation }) =>
            'namespace' in resource &&
            resource.namespace === namespace &&
            allowed.includes(operation.id)
              ? 'allowed'
              : 'forbidden',
        }),
      });
      return createHttpTransport({
        endpoint: `${origin}/temporal`,
        context: scope,
        headers: () => ({ origin }),
        fetch: (input, init) => handler(new Request(input, init)),
      });
    }

    const { describe, update, pollUpdate, signal } = workflowOperations;
    const observer = transportFor([describe.descriptor.id]);
    const operator = transportFor([
      update.descriptor.id,
      pollUpdate.descriptor.id,
      signal.descriptor.id,
    ]);
    const workflowId = `oss-quickstart-${randomUUID()}`;
    const handle = await client.workflow.start<typeof approvalWorkflow>(
      'approvalWorkflow',
      { taskQueue, workflowId, workflowExecutionTimeout: '60 seconds' },
    );
    const execution = {
      kind: 'workflow-execution' as const,
      connectionId: 'quickstart',
      namespace,
      workflowId,
      runId: handle.firstExecutionRunId,
    };
    const updateId = randomUUID();
    const receipt = { execution, updateId };
    const noArguments = { encoding: 'application' as const, values: [] };
    const approval = { ...receipt, name: 'approve', arguments: noArguments };
    const firstWorker = await createWorker();
    await firstWorker.runUntil(async () => {
      const run = await observer.execute(describe, { selector: execution });
      assert.deepEqual(run.execution, execution);
      await assert.rejects(
        observer.execute(update, approval),
        (error) =>
          error instanceof TemporalOperationError &&
          error.detail.code === 'FORBIDDEN' &&
          error.detail.outcome === 'not-dispatched',
      );
      console.log('Read-only operator can describe the Run; approval denied.');

      const accepted = await operator.execute(update, approval);
      assert.equal(accepted.stage, 'accepted');
      assert.equal(accepted.updateId, updateId);
      console.log('Approval accepted:', JSON.stringify(receipt));
    });

    const reconnected = transportFor([
      pollUpdate.descriptor.id,
      signal.descriptor.id,
    ]);
    assert.equal(
      (await reconnected.execute(pollUpdate, receipt)).stage,
      'accepted',
    );
    await reconnected.execute(signal, {
      execution,
      requestId: randomUUID(),
      name: 'releaseApproval',
      arguments: noArguments,
    });

    const replacement = await createWorker();
    await replacement.runUntil(async () => {
      const completed = await reconnected.execute(pollUpdate, {
        ...receipt,
        waitFor: 'completed',
      });
      assert.ok(
        completed.stage === 'completed' && completed.outcome.type === 'success',
      );
      const exactRun = client.workflow.getHandle(workflowId, execution.runId);
      assert.equal(await exactRun.result(), 'approved');
      assert.ok((await exactRun.fetchHistory()).events?.length);
      assert.deepEqual(observations, [execution.runId]);
      console.log('Approval recovered after Worker replacement.');
      console.log('One metadata observation matched the exact Run.');
    });
  } finally {
    await workerConnection.close();
  }
} finally {
  await connection.close();
}

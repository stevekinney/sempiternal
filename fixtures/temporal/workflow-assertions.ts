import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import proto from '@temporalio/proto';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import type { ReplayMetadata } from 'temporal-web-core';
import { createHttpTransport } from 'temporal-web-core/http';
import { interpretPayload } from 'temporal-web-core/codecs';
import { bytesToBase64, workflowOperations } from 'temporal-web-core';
import type { OperationTransport } from 'temporal-web-core';
import {
  createHttpHandler,
  createOperationExecutor,
  createWorkflowOperations,
} from 'temporal-web-core/server';
import { until } from './environment.ts';

export function fixtureTransport(
  client: Client,
  namespace: string,
  denied?: string,
  replay?: ReplayMetadata,
): OperationTransport {
  const origin = 'http://localhost';
  const context = { connectionId: 'fixture', authorizationKey: randomUUID() };
  const executor = createOperationExecutor(
    createWorkflowOperations(client, {
      identity: 'toolkit-fixture',
      historyExportMetadata: () => replay,
    }),
  );
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal: 'fixture-user',
      scope: context,
      authorize: ({ resource, operation }) =>
        'namespace' in resource &&
        resource.namespace === namespace &&
        operation.id !== denied
          ? 'allowed'
          : 'forbidden',
    }),
  });
  return createHttpTransport({
    endpoint: `${origin}/temporal`,
    context,
    headers: () => ({ origin }),
    fetch: (input, init) => handler(new Request(input, init)),
  });
}

export async function verifyWorkflowOperations(
  client: Client,
  namespace: string,
  taskQueue: string,
  prefix: string,
  workflowBundle: WorkflowBundleWithSourceMap,
) {
  const replay = {
    workflowBundle: createHash('sha256')
      .update(workflowBundle.code)
      .digest('hex'),
    dataConverter: 'temporal-sdk-default',
    sdkVersion: toolchain.temporalSdk,
  };
  const transport = fixtureTransport(client, namespace, undefined, replay);
  const operations = workflowOperations;
  const start = {
    namespace,
    taskQueue,
    workflowType: 'probeWorkflow',
    workflowId: `${prefix}-transport`,
    requestId: randomUUID(),
    arguments: { encoding: 'application' as const, values: ['ready'] },
    executionTimeout: { seconds: '45', nanos: 0 },
  };
  const { execution } = await transport.execute(operations.start, start);
  const described = await transport.execute(operations.describe, {
    selector: execution,
  });
  assert.deepEqual(described.execution, execution);
  assert.equal(described.status, 1);

  const payload = {
    metadata: {
      encoding: bytesToBase64(new TextEncoder().encode('json/plain')),
    },
    data: bytesToBase64(new TextEncoder().encode('"wire"')),
  };
  const signal = await transport.execute(operations.signal, {
    execution,
    name: 'finishProbe',
    requestId: randomUUID(),
    arguments: { encoding: 'wire', payloads: [payload] },
  });
  assert.equal(signal.outcome, 'accepted');
  assert.equal(
    await client.workflow
      .getHandle(execution.workflowId, execution.runId)
      .result(),
    'wire',
  );

  const deniedExport = fixtureTransport(
    client,
    namespace,
    operations.exportHistory.descriptor.id,
    replay,
  );
  await assert.rejects(
    deniedExport.execute(operations.exportHistory, { execution }),
    /denied/,
  );
  const exported = await transport.execute(operations.exportHistory, {
    execution,
  });
  assert.deepEqual(exported.metadata, replay);
  await Worker.runReplayHistory(
    { workflowBundle },
    proto.temporal.api.history.v1.History.fromObject(exported.history),
    execution.workflowId,
  );

  const events = [];
  let cursor: string | undefined;
  do {
    const page = await transport.execute(operations.history, {
      execution,
      cursor,
      pageSize: 2,
    });
    events.push(...page.entries);
    assert.ok(!page.cursor || page.cursor !== cursor);
    cursor = page.cursor;
  } while (cursor && events.length < 100);
  assert.ok(!cursor, 'history traversal must finish');
  assert.ok(
    events.length > 2 &&
      events.every((event, position) => event.eventId === String(position + 1)),
  );
  const reverseEvents: string[] = [];
  do {
    const reverse = await transport.execute(operations.reverseHistory, {
      execution,
      cursor,
      pageSize: 2,
    });
    assert.deepEqual(reverse.execution, execution);
    assert.equal(reverse.order, 'newest-first');
    reverseEvents.push(...reverse.entries.map((entry) => entry.eventId));
    assert.ok(!reverse.cursor || reverse.cursor !== cursor);
    cursor = reverse.cursor;
  } while (cursor && reverseEvents.length <= events.length);
  assert.ok(!cursor, 'reverse history traversal must finish');
  assert.deepEqual(
    reverseEvents,
    events.toReversed().map((entry) => entry.eventId),
  );
  const boundary = events.find((event) => event.eventType === 7);
  assert.ok(boundary);
  const prepare = await transport.execute(operations.prepareReset, {
    execution,
    requestId: randomUUID(),
    reason: 'fixture reset',
    workflowTaskFinishEventId: boundary.eventId,
    reapply: 'none',
  });
  assert.deepEqual(prepare.current, execution);
  await assert.rejects(
    transport.execute(operations.prepareReset, {
      ...prepare.input,
      workflowTaskFinishEventId: '1',
    }),
    /eligible Workflow Task/,
  );
  assert.equal(
    (
      await transport.execute(operations.describe, {
        selector: {
          kind: 'workflow-chain',
          connectionId: 'fixture',
          namespace,
          workflowId: execution.workflowId,
        },
      })
    ).execution.runId,
    execution.runId,
  );
  const reset = await transport.execute(operations.reset, prepare.input);
  assert.notEqual(reset.execution.runId, execution.runId);
  assert.deepEqual(
    (await transport.execute(operations.describe, { selector: execution }))
      .execution,
    execution,
  );
  await transport.execute(operations.signal, {
    execution: reset.execution,
    requestId: randomUUID(),
    name: 'finishProbe',
    arguments: { encoding: 'application', values: ['reset-completed'] },
  });
  assert.equal(
    await client.workflow
      .getHandle(reset.execution.workflowId, reset.execution.runId)
      .result(),
    'reset-completed',
  );

  await until(
    'workflow operation fixtures in Visibility',
    (signal) =>
      transport.execute(
        operations.search,
        {
          criteria: {
            namespace,
            query: `WorkflowId = "${execution.workflowId}"`,
          },
          pageSize: 1,
        },
        { signal },
      ),
    (page) => page.entries.length > 0,
  );

  const approvalInput = {
    ...start,
    requestId: randomUUID(),
    workflowId: `${prefix}-approval`,
    workflowType: 'approvalWorkflow',
    arguments: {
      encoding: 'application' as const,
      values: [Date.now() + 25_000],
    },
    conflictPolicy: 'fail' as const,
    update: {
      name: 'decide',
      updateId: randomUUID(),
      arguments: {
        encoding: 'application' as const,
        values: [{ version: 1, decision: 'approved' }],
      },
    },
  };
  const denied = fixtureTransport(
    client,
    namespace,
    operations.updateWithStart.descriptor.id,
  );
  await assert.rejects(
    denied.execute(operations.updateWithStart, approvalInput),
    /denied/,
  );
  const pending = await transport.execute(
    operations.updateWithStart,
    approvalInput,
  );
  assert.equal(pending.stage, 'accepted');
  const approved = pending.execution;
  const beforeRelease = await transport.execute(operations.pollUpdate, {
    execution: approved,
    updateId: pending.updateId,
  });
  assert.equal(beforeRelease.stage, 'accepted');
  await transport.execute(operations.signal, {
    execution: approved,
    requestId: randomUUID(),
    name: 'allowDecision',
    arguments: { encoding: 'application', values: [] },
  });
  const completed = await until(
    'completed approval Update',
    (signal) =>
      transport.execute(
        operations.pollUpdate,
        {
          execution: approved,
          updateId: pending.updateId,
          waitFor: 'completed',
        },
        { signal },
      ),
    (update) => update.stage === 'completed',
  );
  assert.ok(completed.result?.[0]);
  const interpreted = interpretPayload(completed.result[0]);
  assert.deepEqual(interpreted, {
    state: 'interpreted',
    encoding: 'json/plain',
    value: 'approved',
  });
  assert.equal(
    await client.workflow
      .getHandle(approved.workflowId, approved.runId)
      .result(),
    'approved',
  );

  return {
    transportRun: execution,
    resetRun: reset.execution,
    approvalRun: approved,
    updateId: completed.updateId,
    replay,
  };
}

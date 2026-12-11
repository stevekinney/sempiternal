import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import type { Capability, ReplayMetadata } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  bytesToBase64,
  incidentCaptureOperation,
  historyCorpusCaptureOperation,
  workflowOperations,
  workerOperations,
} from 'sempiternal-web';
import type { OperationTransport } from 'sempiternal-web';
import {
  createHttpHandler,
  createTemporalOperator,
} from 'sempiternal-web/server';
import { operationErrorMatches, until } from './environment.ts';
import { verifyReplayRunner } from './replay-assertions.ts';

export function fixtureTransport(
  client: Client,
  namespace: string,
  denied?: string | (() => string | undefined),
  replay?: ReplayMetadata,
  capability?: (name: string) => Capability,
): OperationTransport {
  const origin = 'http://localhost';
  const context = { connectionId: 'fixture', authorizationKey: randomUUID() };
  const { executor } = createTemporalOperator(client, {
    identity: 'toolkit-fixture',
    historyExportMetadata: () => replay,
  });
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal: 'fixture-user',
      scope: context,
      capability,
      authorize: ({ resource, operation }) =>
        'namespace' in resource &&
        resource.namespace === namespace &&
        operation.id !== (typeof denied === 'function' ? denied() : denied)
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
  probe: { workflowId: string; runId: string },
) {
  const replay = {
    workflowBundle: createHash('sha256')
      .update(workflowBundle.code)
      .digest('hex'),
    dataConverter: 'temporal-sdk-default',
    sdkVersion: toolchain.temporalSdk,
  };
  let deniedOperation: string | undefined;
  const operations = workflowOperations;
  const supported: Capability = { state: 'supported', maturity: 'stable' };
  let resetCapability: Capability = supported;
  const transport = fixtureTransport(
    client,
    namespace,
    () => deniedOperation,
    replay,
    (name) =>
      name === operations.reset.descriptor.capability
        ? resetCapability
        : supported,
  );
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
  assert.equal(described.status, 'running');

  const diagnosticOnly = fixtureTransport(
    client,
    namespace,
    operations.exportHistory.descriptor.id,
  );
  const runningDiagnostic = await diagnosticOnly.execute(
    operations.exportDiagnosticHistory,
    { execution },
  );
  assert.deepEqual(runningDiagnostic.execution, execution);
  assert.ok(runningDiagnostic.timeline.length > 0);
  assert.equal(runningDiagnostic.replayable, false);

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

  await assert.rejects(
    transport.execute(operations.query, {
      execution,
      name: 'probeState',
      arguments: { encoding: 'application', values: [] },
      rejectWhen: 'closed',
    }),
    operationErrorMatches('CONFLICT', 'rejected'),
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
  const { workflowId, runId } = execution;
  const corpus = await transport.execute(historyCorpusCaptureOperation, {
    namespace,
    runs: [{ workflowId, runId }, probe],
  });
  await verifyReplayRunner(exported, workflowBundle, corpus);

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
  const diagnostic = await diagnosticOnly.execute(
    operations.exportDiagnosticHistory,
    { execution },
  );
  assert.deepEqual(diagnostic.manifest, {
    strategy: 'allowlisted-event-metadata',
    retainedEventFields: ['eventId', 'eventType', 'eventTime'],
  });
  assert.equal(diagnostic.mode, 'redacted-diagnostic');
  assert.equal(diagnostic.source, 'history');
  assert.equal(diagnostic.replayable, false);
  assert.deepEqual(
    diagnostic.timeline,
    events.map(({ eventId, eventType, eventTime }) => ({
      eventId,
      eventType,
      eventTime,
    })),
  );
  assert.ok(!('history' in diagnostic));
  assert.ok(!('metadata' in diagnostic));
  assert.ok(JSON.stringify(exported).includes(payload.data));
  assert.ok(!JSON.stringify(diagnostic).includes(payload.data));
  assert.ok(JSON.stringify(exported).includes('finishProbe'));
  assert.ok(!JSON.stringify(diagnostic).includes('finishProbe'));
  const capture = await transport.execute(incidentCaptureOperation, {
    execution,
  });
  assert.equal(capture.workflow.status, 'completed');
  assert.equal(capture.history.state, 'captured');
  assert.deepEqual(capture.history.data.timeline, diagnostic.timeline);
  assert.ok(!Object.hasOwn(capture, 'replayHistory'));
  assert.ok(!JSON.stringify(capture).includes(payload.data));
  assert.ok(!JSON.stringify(capture).includes('finishProbe'));

  const withReplay = await transport.execute(incidentCaptureOperation, {
    execution,
    includeReplayHistory: true,
  });
  assert.equal(withReplay.replayHistory?.state, 'captured');
  assert.deepEqual(withReplay.replayHistory.data.history, exported.history);
  assert.ok(!JSON.stringify(withReplay.history).includes(payload.data));
  const withoutReplayGrant = await deniedExport.execute(
    incidentCaptureOperation,
    {
      execution,
      includeReplayHistory: true,
    },
  );
  assert.deepEqual(withoutReplayGrant.replayHistory, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.equal(withoutReplayGrant.history.state, 'captured');
  deniedOperation = operations.history.descriptor.id;
  const withoutHistoryGrant = await transport.execute(
    incidentCaptureOperation,
    {
      execution,
      includeReplayHistory: true,
    },
  );
  assert.deepEqual(withoutHistoryGrant.history, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.deepEqual(
    withoutHistoryGrant.replayHistory,
    withoutHistoryGrant.history,
  );
  deniedOperation = workerOperations.queueSection.descriptor.id;
  const withoutQueueGrant = await transport.execute(incidentCaptureOperation, {
    execution,
  });
  assert.equal(withoutQueueGrant.taskQueue.state, 'captured');
  assert.deepEqual(withoutQueueGrant.taskQueue.data.workflow, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.equal(withoutQueueGrant.workers.state, 'captured');
  assert.deepEqual(
    withoutQueueGrant.workers.data.workflowPollers,
    withoutQueueGrant.taskQueue.data.workflow,
  );
  deniedOperation = workerOperations.list.descriptor.id;
  const withoutWorkerGrant = await transport.execute(incidentCaptureOperation, {
    execution,
  });
  assert.equal(withoutWorkerGrant.workers.state, 'captured');
  assert.deepEqual(withoutWorkerGrant.workers.data.inventory, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  deniedOperation = undefined;
  for (const denied of [
    operations.exportDiagnosticHistory,
    operations.history,
  ]) {
    deniedOperation = denied.descriptor.id;
    await assert.rejects(
      transport.execute(operations.exportDiagnosticHistory, { execution }),
      operationErrorMatches('FORBIDDEN', 'not-dispatched'),
    );
  }
  deniedOperation = undefined;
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
  assert.deepEqual(prepare.boundary, {
    eventId: boundary.eventId,
    eventTime: boundary.eventTime,
    eventType: boundary.eventType,
  });
  assert.equal(prepare.currentStatus, 'completed');
  assert.equal(prepare.authorization, 'allowed');
  assert.deepEqual(prepare.capability, supported);
  const unreported = await diagnosticOnly.execute(
    operations.prepareReset,
    prepare.input,
  );
  assert.equal(unreported.capability.state, 'unknown');
  resetCapability = {
    state: 'disabled',
    reason: 'Disabled in the fixture context.',
  };
  const disabled = await transport.execute(
    operations.prepareReset,
    prepare.input,
  );
  assert.deepEqual(disabled.capability, resetCapability);
  await assert.rejects(
    transport.execute(operations.reset, prepare.input),
    operationErrorMatches('DISABLED', 'not-dispatched'),
  );
  resetCapability = supported;
  await assert.rejects(
    transport.execute(operations.prepareReset, {
      ...prepare.input,
      workflowTaskFinishEventId: '1',
    }),
    /eligible Workflow Task/,
  );
  const activityRun = await client.workflow.start('manyHistoryEvents', {
    workflowId: `${prefix}-reset-ineligible-activity`,
    taskQueue,
    args: [1],
    workflowExecutionTimeout: '10s',
  });
  assert.equal(await activityRun.result(), 1);
  const activityExecution = {
    ...execution,
    workflowId: activityRun.workflowId,
    runId: activityRun.firstExecutionRunId,
  };
  const activityHistory = await transport.execute(operations.history, {
    execution: activityExecution,
  });
  const activityBoundary = activityHistory.entries.find(
    ({ type }) => type === 'activity-task-started',
  );
  assert.ok(activityBoundary);
  await assert.rejects(
    transport.execute(operations.prepareReset, {
      ...prepare.input,
      execution: activityExecution,
      observedCurrentRunId: undefined,
      requestId: randomUUID(),
      workflowTaskFinishEventId: activityBoundary.eventId,
    }),
    operationErrorMatches('INVALID_INPUT', 'not-dispatched'),
  );

  deniedOperation = operations.reset.descriptor.id;
  await assert.rejects(
    transport.execute(operations.reset, prepare.input),
    operationErrorMatches('FORBIDDEN', 'not-dispatched'),
  );
  deniedOperation = undefined;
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
  await assert.rejects(
    transport.execute(operations.reset, {
      ...prepare.input,
      requestId: randomUUID(),
    }),
    operationErrorMatches('CONFLICT', 'not-dispatched'),
  );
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

  return {
    transportRun: execution,
    resetRun: reset.execution,
    resetRevalidation: {
      preparedBoundary: boundary.eventId,
      rejectedActivityBoundary: {
        execution: activityExecution,
        eventId: activityBoundary.eventId,
      },
      deniedAfterPrepare: true,
      disabledAfterPrepare: true,
      staleCurrentRunRejected: true,
    },
    replay,
    diagnosticExport: {
      runningEvents: runningDiagnostic.timeline.length,
      closedEvents: diagnostic.timeline.length,
      retainedEventFields: diagnostic.manifest.retainedEventFields,
      replayable: diagnostic.replayable,
    },
  };
}

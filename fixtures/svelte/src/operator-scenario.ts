import {
  doctorOperation,
  compareIncidentHistories,
  historyCompareOperation,
  historyCorpusCaptureOperation,
  verifyReplayCorpus,
  hostOperations,
  incidentCaptureOperation,
  operationRequestSchema,
  resetPlanOperations,
  savedViewOperations,
  workflowOperations,
  workflowExplainOperation,
} from 'sempiternal-web';
import type {
  ConnectionContext,
  OperationOutput,
  WorkflowExecution,
} from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import { createCommandTracker, createReadResource } from 'temporal-svelte';

export async function sharedOperatorContracts(
  execution: WorkflowExecution,
  context: ConnectionContext,
  check: (condition: unknown, message: string) => void,
) {
  const describe = workflowOperations.describe;
  const start = workflowOperations.start;
  const requests: string[] = [];
  const replayMetadata = {
    workflowBundle: 'example',
    dataConverter: 'example',
    sdkVersion: 'example',
  };
  const corpusInput = {
    namespace: execution.namespace,
    runs: [{ workflowId: execution.workflowId, runId: execution.runId }],
  };
  const transport = createHttpTransport({
    endpoint: '/temporal',
    context,
    async fetch(_, init) {
      const request = operationRequestSchema.parse(
        JSON.parse(String(init?.body)),
      );
      requests.push(request.operation);
      check(
        request.context.authorizationKey === context.authorizationKey,
        'Missing authorization scope',
      );
      if (request.operation === start.descriptor.id) {
        start.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: {
            execution,
            disposition: 'started',
            outcome: 'accepted',
            observation: {},
          },
        });
      }
      if (request.operation === doctorOperation.descriptor.id) {
        doctorOperation.input.parse(request.input);
        const pass = { status: 'pass', message: 'Verified' };
        return Response.json({
          version: 1,
          ok: true,
          data: {
            ok: true,
            checks: {
              connectivity: pass,
              tls: pass,
              auth: pass,
              namespace: pass,
              codec: pass,
            },
          },
        });
      }
      if (request.operation === resetPlanOperations.discover.descriptor.id) {
        resetPlanOperations.discover.input.parse(request.input);
        const boundary = {
          eventId: '4',
          eventType: 7,
          type: 'workflow-task-completed',
        };
        return Response.json({
          version: 1,
          ok: true,
          data: {
            execution,
            points: [{ boundary }],
          } satisfies OperationOutput<typeof resetPlanOperations.discover>,
        });
      }
      if (request.operation === savedViewOperations.get.descriptor.id) {
        const { name, namespace } = savedViewOperations.get.input.parse(
          request.input,
        );
        return Response.json({
          version: 1,
          ok: true,
          data: {
            name,
            preset: {
              version: 1,
              criteria: { namespace, query: 'ExecutionStatus = "Failed"' },
            },
          },
        });
      }
      if (request.operation === hostOperations.devStatus.descriptor.id) {
        hostOperations.devStatus.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: { state: 'closed' },
        });
      }
      if (request.operation === historyCorpusCaptureOperation.descriptor.id) {
        historyCorpusCaptureOperation.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: {
            version: 1,
            mode: 'replay-corpus',
            selection: {
              kind: 'exact',
              connectionId: execution.connectionId,
              namespace: execution.namespace,
              source: 'history',
            },
            capturedAt: 1,
            entries: [
              {
                state: 'captured',
                history: {
                  version: 1,
                  mode: 'encoded',
                  execution,
                  metadata: replayMetadata,
                  history: {
                    events: [
                      {
                        eventId: '1',
                        eventType: 1,
                        workflowExecutionStartedEventAttributes: {},
                      },
                      {
                        eventId: '2',
                        eventType: 2,
                        workflowExecutionCompletedEventAttributes: {},
                      },
                    ],
                  },
                },
              },
            ],
            sha256:
              '3b276b01e39a9a7c92d99e8a7a6963febb3a0804e5c47cd712a7fd5f80db9dd5',
          },
        });
      }
      if (request.operation === hostOperations.historyReplay.descriptor.id) {
        hostOperations.historyReplay.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: {
            version: 1,
            results: [
              {
                name: 'corpus example',
                status: 'passed',
                execution,
                metadata: replayMetadata,
              },
            ],
          },
        });
      }
      if (request.operation === workflowExplainOperation.descriptor.id) {
        const { execution } = workflowExplainOperation.input.parse(
          request.input,
        );
        return Response.json({
          version: 1,
          ok: true,
          data: {
            execution,
            summary: 'Workflow is running. Observed one pending work item.',
            workflow: { status: 'running', statusCode: 1, observedAt: 1 },
            history: {
              state: 'complete',
              pages: 1,
              eventCount: 2,
              lastEventId: '2',
              observedAt: 1,
            },
            events: [
              {
                eventId: '1',
                eventType: 1,
                type: 'workflow-execution-started',
              },
              { eventId: '2', eventType: 5, type: 'workflow-task-scheduled' },
            ],
            blocking: {
              state: 'observed-pending-work',
              work: [
                {
                  kind: 'workflow-task',
                  state: 'scheduled',
                  source: 'describe',
                  eventId: '2',
                },
              ],
            },
            taskQueue: { state: 'unavailable', code: 'UNSUPPORTED' },
          },
        });
      }
      if (request.operation === historyCompareOperation.descriptor.id) {
        const input = historyCompareOperation.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: compareIncidentHistories(input),
        });
      }
      if (request.operation === incidentCaptureOperation.descriptor.id) {
        const input = incidentCaptureOperation.input.parse(request.input);
        check(
          !input.includeReplayHistory,
          'Incident capture opted into replay',
        );
        const unavailable = { state: 'unavailable', code: 'UNSUPPORTED' };
        return Response.json({
          version: 1,
          ok: true,
          data: {
            version: 1,
            capturedAt: 1000,
            execution,
            workflow: { status: 'running', statusCode: 1 },
            history: {
              state: 'captured',
              data: {
                version: 1,
                mode: 'redacted-diagnostic',
                replayable: false,
                execution,
                source: 'history',
                manifest: {
                  strategy: 'allowlisted-event-metadata',
                  retainedEventFields: ['eventId', 'eventType', 'eventTime'],
                },
                timeline: [
                  { eventId: '1', eventType: 1 },
                  { eventId: '2', eventType: 2 },
                ],
              },
            },
            taskQueue: unavailable,
            workers: unavailable,
          },
        });
      }
      if (request.operation === hostOperations.codecStart.descriptor.id) {
        hostOperations.codecStart.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: { state: 'running', endpoint: 'http://127.0.0.1:8081' },
        });
      }
      describe.input.parse(request.input);
      return Response.json({
        version: 1,
        ok: true,
        data: {
          execution,
          status: 'running',
          statusCode: 1,
          versioningOverride: { type: 'none' },
          observation: {},
        },
      });
    },
  });
  const scopeKey = () => context.authorizationKey;
  const commands = createCommandTracker({ scopeKey });
  const resource = createReadResource({
    operationId: describe.descriptor.id,
    readInput: () => ({ selector: execution }),
    key: ({ selector }) => selector.runId,
    scopeKey,
    read: (input, signal) => transport.execute(describe, input, { signal }),
  });
  const diagnostics = createReadResource({
    operationId: doctorOperation.descriptor.id,
    readInput: () => ({ namespace: execution.namespace }),
    key: ({ namespace }) => namespace,
    scopeKey,
    read: (input, signal) =>
      transport.execute(doctorOperation, input, { signal }),
  });
  const incident = createReadResource({
    operationId: incidentCaptureOperation.descriptor.id,
    readInput: () => ({ execution }),
    key: ({ execution }) => execution.runId,
    scopeKey,
    read: (input, signal) =>
      transport.execute(incidentCaptureOperation, input, { signal }),
  });
  try {
    const input = {
      namespace: execution.namespace,
      workflowId: execution.workflowId,
      workflowType: 'Example',
      taskQueue: 'example',
      requestId: 'shared-operator-start',
      arguments: { encoding: 'application' as const, values: [] },
    };
    const started = await commands.run(
      start.descriptor,
      start.reference(start.input.parse(input), context),
      () => transport.execute(start, input),
    );
    check(
      started.execution.runId === execution.runId &&
        commands.commands[0]?.status === 'success',
      'Start did not report acceptance',
    );
    await resource.refresh();
    check(
      resource.result?.data.execution.runId === execution.runId &&
        resource.result.data.status === 'running',
      'Describe did not publish the exact run',
    );
    await diagnostics.refresh();
    check(diagnostics.result?.data.ok, 'Doctor did not publish its report');
    await incident.refresh();
    check(
      incident.result?.data.execution.runId === execution.runId &&
        incident.result.data.history.state === 'captured' &&
        !Object.hasOwn(incident.result.data, 'replayHistory'),
      'Incident capture did not publish the artifact',
    );
    const left = incident.result?.data;
    if (!left || left.history.state !== 'captured')
      throw new Error('Incident fixture History is unavailable');
    const rightExecution = {
      ...execution,
      runId: 'd33d5ef5-dfbc-4eab-8d47-6211d277fa9b',
    };
    const right = incidentCaptureOperation.output.parse({
      ...left,
      execution: rightExecution,
      history: {
        state: 'captured',
        data: {
          ...left.history.data,
          execution: rightExecution,
          timeline: [
            { eventId: '1', eventType: 1 },
            { eventId: '2', eventType: 3 },
          ],
        },
      },
    });
    const difference = createReadResource({
      operationId: historyCompareOperation.descriptor.id,
      readInput: () => ({ left, right }),
      key: ({ left, right }) =>
        JSON.stringify([left.execution, right.execution]),
      scopeKey,
      read: (input, signal) =>
        transport.execute(historyCompareOperation, input, { signal }),
    });
    try {
      await difference.refresh();
      const report = difference.result?.data;
      check(
        report?.status === 'different' &&
          report.mode === 'timeline' &&
          report.right.runId === rightExecution.runId &&
          report.firstDivergence.reason === 'event-type' &&
          report.firstDivergence.left.eventId === '2',
        'History comparison did not publish the first divergence',
      );
    } finally {
      difference.dispose();
    }
    const explanation = createReadResource({
      operationId: workflowExplainOperation.descriptor.id,
      readInput: () => ({ execution }),
      key: ({ execution }) => execution.runId,
      scopeKey,
      read: (input, signal) =>
        transport.execute(workflowExplainOperation, input, { signal }),
    });
    try {
      await explanation.refresh();
      const report = explanation.result?.data;
      check(
        report?.execution.runId === execution.runId &&
          report.blocking.work[0]?.eventId === '2' &&
          report.events.at(-1)?.eventId === '2',
        'Workflow explanation did not publish its Event ID evidence',
      );
    } finally {
      explanation.dispose();
    }
    const corpusResource = createReadResource({
      operationId: historyCorpusCaptureOperation.descriptor.id,
      readInput: () => corpusInput,
      key: () => execution.runId,
      scopeKey,
      read: (input, signal) =>
        transport.execute(historyCorpusCaptureOperation, input, { signal }),
    });
    try {
      await corpusResource.refresh();
      const corpus = await verifyReplayCorpus(corpusResource.result?.data);
      const entry = corpus.entries[0];
      check(
        entry?.state === 'captured' &&
          entry.history.execution.runId === execution.runId,
        'Replay corpus did not preserve the exact run',
      );
      const replayPreset = { preset: 'corpus-example' };
      const report = await commands.run(
        hostOperations.historyReplay.descriptor,
        hostOperations.historyReplay.reference(replayPreset, context),
        () => transport.execute(hostOperations.historyReplay, replayPreset),
      );
      check(
        report.results[0]?.status === 'passed',
        'Corpus replay did not publish its result',
      );
    } finally {
      corpusResource.dispose();
    }
    const recovery = createReadResource({
      operationId: resetPlanOperations.discover.descriptor.id,
      readInput: () => ({ execution }),
      key: () => execution.runId,
      scopeKey,
      read: (input, signal) =>
        transport.execute(resetPlanOperations.discover, input, { signal }),
    });
    try {
      await recovery.refresh();
      const boundary = recovery.result?.data.points[0]?.boundary;
      check(
        boundary?.eventId === '4' &&
          boundary.type === 'workflow-task-completed',
        'Reset point did not preserve its Event ID and readable type',
      );
      const view = await transport.execute(savedViewOperations.get, {
        namespace: execution.namespace,
        name: 'recent-failures',
      });
      check(view.name === 'recent-failures', 'Saved view was not available');
      const development = await transport.execute(hostOperations.devStatus, {
        preset: 'example',
      });
      check(
        development.state === 'closed',
        'Development status was not available',
      );
    } finally {
      recovery.dispose();
    }
    const preset = { preset: 'example' };
    const codec = await commands.run(
      hostOperations.codecStart.descriptor,
      hostOperations.codecStart.reference(preset, context),
      () => transport.execute(hostOperations.codecStart, preset),
    );
    check(codec.state === 'running', 'Codec start did not publish its state');
    check(
      requests.join(',') ===
        'workflow.start,workflow.describe,connection.doctor,incident.capture,history.compare,workflow.explain,history.corpus.capture,host.history.replay,workflow.reset-points,view.get,host.dev.status,host.codec.start',
      'Unexpected gateway operation',
    );
  } finally {
    commands.dispose();
    resource.dispose();
    diagnostics.dispose();
    incident.dispose();
  }
}

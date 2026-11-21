import { doctorOperation } from './doctor.js';
import { appendHistory, emptyHistory } from './history.js';
import { inspectHistoryEventDetails } from './history-events.js';
import type { OperationTransport, RequestOptions } from './operation.js';
import { namespaceOperations } from './operations/administration.js';
import { operationErrorSchema, TemporalOperationError } from './protocol.js';
import type { OperationError } from './protocol.js';
import { referenceKey } from './references.js';
import type { WorkflowExecution } from './references.js';
import { workflowExplainOperation } from './workflow-explain.js';
import { workflowOperations } from './workflow.js';

export const diagnosticRecipeCatalog = [
  {
    id: 'diagnoseActivityTimeout',
    title: 'Diagnose a recorded Activity timeout',
    operations: [workflowOperations.history.descriptor.id],
  },
  {
    id: 'diagnoseRepeatedWorkflowTaskFailures',
    title: 'Diagnose Workflow Task failures on a running Workflow',
    operations: [workflowExplainOperation.descriptor.id],
  },
  {
    id: 'verifyTemporalConnection',
    title: 'Verify a Temporal connection',
    operations: [doctorOperation.descriptor.id],
  },
  {
    id: 'explainWorkflowRuleAvailability',
    title: 'Explain Workflow Rule availability on the connected server',
    operations: [
      namespaceOperations.systemInformation.descriptor.id,
      namespaceOperations.listRules.descriptor.id,
    ],
  },
] as const;

export const diagnosticRecipes = {
  /** Distinguish queue wait from execution time using linked History events. */
  async diagnoseActivityTimeout(
    transport: OperationTransport,
    {
      execution,
      activityId,
    }: { execution: WorkflowExecution; activityId: string },
    options?: RequestOptions,
  ) {
    let history = emptyHistory(execution);
    for (let page = 0; page < 4; page++) {
      const result = await transport.execute(
        workflowOperations.history,
        {
          execution,
          pageSize: 100,
          cursor: history.cursor,
        },
        options,
      );
      history = appendHistory(history, result, 400);
      if (!history.cursor || history.truncated) break;
    }
    const scheduled = history.events.find(
      (event) =>
        event.type === 'activity-task-scheduled' &&
        event.attributes.activityId === activityId,
    );
    const timedOut =
      scheduled &&
      history.events.find(
        (event) =>
          event.type === 'activity-task-timed-out' &&
          event.attributes.scheduledEventId === scheduled.eventId,
      );
    const insufficient = {
      execution,
      activityId,
      assessment: 'insufficient-evidence' as const,
      ...(scheduled && { scheduledEventId: scheduled.eventId }),
      ...(timedOut && { timeoutEventId: timedOut.eventId }),
    };
    if (!scheduled || timedOut?.type !== 'activity-task-timed-out')
      return insufficient;
    const { failure } = inspectHistoryEventDetails(timedOut);
    const timeoutType =
      failure?.info.type === 'timeout'
        ? failure.info.attributes.timeoutType
        : undefined;
    const startedId = timedOut.attributes.startedEventId;
    const evidence = {
      execution,
      activityId,
      scheduledEventId: scheduled.eventId,
      timeoutEventId: timedOut.eventId,
    };
    // Temporal's TimeoutType enum uses 1 for Start-to-Close and 2 for Schedule-to-Start.
    if (timeoutType === 2 && (!startedId || startedId === '0'))
      return { ...evidence, assessment: 'schedule-to-start' as const };
    const started = startedId ? history.byId.get(startedId) : undefined;
    if (
      timeoutType === 1 &&
      started?.type === 'activity-task-started' &&
      started.attributes.scheduledEventId === scheduled.eventId
    )
      return {
        ...evidence,
        assessment: 'start-to-close' as const,
        startedEventId: started.eventId,
      };
    return insufficient;
  },

  /** Report recorded task failures and retry evidence separately from Workflow status. */
  async diagnoseRepeatedWorkflowTaskFailures(
    transport: OperationTransport,
    execution: WorkflowExecution,
    options?: RequestOptions,
  ) {
    const report = await transport.execute(
      workflowExplainOperation,
      { execution },
      options,
    );
    if (referenceKey(report.execution) !== referenceKey(execution))
      throw new Error('Explain resolved a different Workflow execution.');
    const failureEventIds = report.events
      .filter(({ type }) => type === 'workflow-task-failed')
      .map(({ eventId }) => eventId);
    const pendingAttempt = report.blocking.work.find(
      ({ kind }) => kind === 'workflow-task',
    )?.attempt;
    const running =
      report.workflow.status === 'running' &&
      report.blocking.state !== 'closed';
    const assessment = !running
      ? 'insufficient-evidence'
      : failureEventIds.length >= 2
        ? 'running-with-repeated-task-failures'
        : failureEventIds.length === 1 &&
            pendingAttempt !== undefined &&
            pendingAttempt >= 3
          ? 'running-with-failure-and-retries'
          : 'insufficient-evidence';
    return {
      execution,
      workflowStatus: report.workflow.status,
      assessment,
      failureEventIds,
      ...(pendingAttempt !== undefined && { pendingAttempt }),
    };
  },

  /** Verify the host's selected profile without reading or returning its credentials. */
  verifyTemporalConnection(
    transport: OperationTransport,
    namespace: string,
    options?: RequestOptions,
  ) {
    return transport.execute(doctorOperation, { namespace }, options);
  },

  /** Probe Rule administration and explain a previously observed manual-trigger rejection. */
  async explainWorkflowRuleAvailability(
    transport: OperationTransport,
    {
      namespace,
      triggerError,
    }: { namespace: string; triggerError?: OperationError },
    options?: RequestOptions,
  ) {
    const { serverVersion } = await transport.execute(
      namespaceOperations.systemInformation,
      {},
      options,
    );
    const administration = await transport
      .execute(namespaceOperations.listRules, { namespace }, options)
      .then(() => ({ state: 'available' as const }))
      .catch((cause: unknown) => {
        if (!(cause instanceof TemporalOperationError)) throw cause;
        if (cause.detail.code === 'DISABLED')
          return {
            state: 'disabled' as const,
            code: cause.detail.code,
            guidance:
              'Enable frontend.workflowRulesAPIsEnabled for this namespace on a server that supports Workflow Rules.',
          };
        if (cause.detail.code === 'UNSUPPORTED')
          return {
            state: 'unsupported' as const,
            code: cause.detail.code,
            guidance:
              'Use a Temporal Server version that supports Workflow Rule administration.',
          };
        throw cause;
      });
    const observed = operationErrorSchema.optional().parse(triggerError);
    const resource = observed?.resource;
    const unsupported =
      observed?.code === 'UNSUPPORTED' &&
      observed.outcome === 'rejected' &&
      observed.operationId === namespaceOperations.triggerRule.descriptor.id &&
      resource?.kind === 'workflow-execution' &&
      resource.namespace === namespace &&
      resource.connectionId === transport.context.connectionId;
    return {
      namespace,
      serverVersion,
      administration,
      manualTrigger: unsupported
        ? {
            state: 'unsupported' as const,
            code: 'UNSUPPORTED' as const,
            guidance:
              'This server rejected manual triggering. The administration flag does not establish support for this command.',
          }
        : { state: 'unverified' as const },
    };
  },
};

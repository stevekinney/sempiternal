import { historyEventDefinitions } from './history-event-definitions.js';
import { workflowExplainOperation } from './workflow-explain.js';
import { workflowOperations } from './workflow.js';
import { resetPlanOperations, verifyResetPlan } from './reset-plans.js';
import { referenceKey } from './references.js';
import type { WorkflowExecution } from './references.js';
import type { OperationInput, OperationTransport } from './operation.js';
import type { OperationError } from './protocol.js';

/** Discover the operations used by each built-in, executable recipe. */
export const operatorRecipeCatalog = [
  {
    id: 'diagnoseStuckRun',
    title: 'Diagnose a stuck Workflow run',
    operations: [workflowExplainOperation.descriptor.id],
  },
  {
    id: 'recoverLostStart',
    title: 'Recover a lost start response',
    operations: [
      workflowOperations.describe.descriptor.id,
      workflowOperations.start.descriptor.id,
    ],
  },
  {
    id: 'reviewResetPlan',
    title: 'Review a Workflow reset plan',
    operations: [
      resetPlanOperations.discover.descriptor.id,
      resetPlanOperations.prepare.descriptor.id,
    ],
  },
] as const;

type Start = OperationInput<typeof workflowOperations.start>;
type Review = Omit<
  OperationInput<typeof resetPlanOperations.prepare>,
  'workflowTaskFinishEventId' | 'observedCurrentRunId'
>;

/** Execute bounded operator recipes using the caller's scoped transport. */
export const operatorRecipes = {
  async diagnoseStuckRun(
    transport: OperationTransport,
    execution: WorkflowExecution,
  ) {
    const report = await transport.execute(workflowExplainOperation, {
      execution,
    });
    if (referenceKey(report.execution) !== referenceKey(execution))
      throw new Error('Explain resolved a different Workflow execution.');
    const task = report.blocking.work.find(
      (item) =>
        item.kind === 'workflow-task' &&
        item.state === 'scheduled' &&
        item.eventId &&
        report.events.some(
          ({ eventId, type }) =>
            eventId === item.eventId && type === 'workflow-task-scheduled',
        ),
    );
    const queue = report.taskQueue;
    if (
      report.workflow.status !== 'running' ||
      !task?.eventId ||
      queue.state !== 'observed' ||
      queue.recentPollers.state !== 'reported' ||
      queue.recentPollers.count !== 0
    )
      return { assessment: 'insufficient-evidence' as const, execution };
    return {
      assessment: 'scheduled-task-no-recent-pollers' as const,
      execution,
      eventId: task.eventId,
      taskQueue: queue.name,
      recentPollers: queue.recentPollers.count,
    };
  },

  async recoverLostStart(
    transport: OperationTransport,
    {
      input,
      error,
      receipt,
    }: {
      input: Start;
      error: Pick<OperationError, 'code' | 'retry'>;
      receipt: { requestId: string };
    },
  ) {
    if (
      error.code !== 'UNKNOWN_OUTCOME' ||
      error.retry !== 'reconcile-first' ||
      !receipt.requestId ||
      input.requestId !== receipt.requestId ||
      input.conflictPolicy !== 'fail' ||
      input.reusePolicy !== 'reject-duplicate'
    )
      throw new Error(
        'Recovery requires the original receipt and a start that rejects existing or reused Workflow IDs.',
      );
    const { execution } = await transport.execute(workflowOperations.describe, {
      selector: {
        kind: 'workflow-chain',
        connectionId: transport.context.connectionId,
        namespace: input.namespace,
        workflowId: input.workflowId,
      },
    });
    const recovered = await transport.execute(workflowOperations.start, input);
    if (referenceKey(execution) !== referenceKey(recovered.execution))
      throw new Error(
        'The same start request did not confirm the observed Run ID.',
      );
    return { execution: recovered.execution, requestId: receipt.requestId };
  },

  async reviewResetPlan(transport: OperationTransport, input: Review) {
    let cursor: string | undefined;
    for (let count = 0; count < 4; count++) {
      const page = await transport.execute(resetPlanOperations.discover, {
        execution: input.execution,
        pageSize: 100,
        cursor,
      });
      if (referenceKey(page.execution) !== referenceKey(input.execution))
        throw new Error(
          'Reset points resolved a different Workflow execution.',
        );
      const point = page.points.find(
        ({ boundary }) =>
          boundary.eventType ===
          historyEventDefinitions['workflow-task-completed'][0],
      );
      if (point) {
        const plan = await transport.execute(resetPlanOperations.prepare, {
          ...input,
          workflowTaskFinishEventId: point.boundary.eventId,
        });
        const verified = await verifyResetPlan(plan);
        if (
          referenceKey(verified.prepared.source) !==
            referenceKey(input.execution) ||
          verified.prepared.boundary.eventId !== point.boundary.eventId
        )
          throw new Error(
            'The reset plan does not match the selected Run and Event ID.',
          );
        return verified;
      }
      if (!page.cursor || page.cursor === cursor) break;
      cursor = page.cursor;
    }
    throw new Error(
      'No completed Workflow Task reset point was found in the bounded sample.',
    );
  },
};

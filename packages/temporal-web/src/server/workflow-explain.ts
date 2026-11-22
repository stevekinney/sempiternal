import type { z } from 'zod';
import {
  appendHistory,
  emptyHistory,
  observedFailures,
  observedPendingWork,
} from '../history.js';
import { isHistoryClose } from '../history-events.js';
import type { Operation } from '../operation.js';
import { workerOperations } from '../operations/workers.js';
import { TemporalOperationError } from '../protocol.js';
import type { OperationError } from '../protocol.js';
import { referenceKey } from '../references.js';
import type { TaskQueueReference, WorkflowExecution } from '../references.js';
import { isTaskQueueSection } from '../task-queue.js';
import { eventIdSchema } from '../wire.js';
import { workflowExplainOperation } from '../workflow-explain.js';
import type { WorkflowExplanation } from '../workflow-explain.js';
import { workflowOperations } from '../workflow.js';
import type { WorkflowDescription } from '../workflow.js';
import { installOperation } from './execute.js';
import type { OperationExecutor } from './execute.js';
import { describedWorkflowTaskQueue } from './workflow-information.js';

const pageSize = 100;
const maximumPages = 4;
const maximumEvents = pageSize * maximumPages;
const unavailable = (code: OperationError['code']) => ({
  state: 'unavailable' as const,
  code,
});

function pendingWork(
  workflow: WorkflowDescription,
  sample: ReturnType<typeof emptyHistory>,
  complete: boolean,
  observedAt: number,
): WorkflowExplanation['blocking'] {
  // A terminal event observed after Describe means its pending fields may be stale.
  if (isHistoryClose(sample.events.at(-1)))
    return { state: 'closed', work: [] };
  if (workflow.status === 'paused') return { state: 'paused', work: [] };
  if (workflow.status !== 'running')
    return {
      state: !['unknown', 'unspecified'].includes(workflow.status)
        ? 'closed'
        : 'unknown',
      work: [],
    };
  const pending = observedPendingWork(
    workflow.observation,
    workflow.execution,
    observedAt,
  );
  const timers = new Map<string, string>();
  const activities = new Map<string, string>();
  let workflowTaskEventId: string | undefined;
  if (complete) {
    for (const event of sample.events) {
      switch (event.type) {
        case 'timer-started':
          timers.set(event.eventId, event.attributes.timerId ?? event.eventId);
          break;
        case 'timer-fired':
        case 'timer-canceled':
          if (event.attributes.startedEventId)
            timers.delete(event.attributes.startedEventId);
          break;
        case 'activity-task-scheduled':
          if (event.attributes.activityId)
            activities.set(event.eventId, event.attributes.activityId);
          break;
        case 'activity-task-completed':
        case 'activity-task-failed':
        case 'activity-task-canceled':
        case 'activity-task-timed-out':
          if (event.attributes.scheduledEventId)
            activities.delete(event.attributes.scheduledEventId);
          break;
        case 'workflow-task-scheduled':
          workflowTaskEventId = event.eventId;
          break;
        case 'workflow-task-completed':
        case 'workflow-task-timed-out':
        case 'workflow-task-failed':
          if (event.attributes.scheduledEventId === workflowTaskEventId)
            workflowTaskEventId = undefined;
          break;
      }
    }
  }
  const activityEvents = new Map(
    [...activities].map(([eventId, id]) => [id, eventId]),
  );
  const work: WorkflowExplanation['blocking']['work'][number][] = [
    ...pending.activities.map(({ activityId, state, attempt }) => {
      const eventId = activityEvents.get(activityId);
      return {
        kind: 'activity' as const,
        source: 'describe' as const,
        id: activityId,
        state,
        attempt,
        ...(eventId && { eventId }),
      };
    }),
    ...pending.children.map(({ workflowId, initiatedId }) => ({
      kind: 'child-workflow' as const,
      source: 'describe' as const,
      id: workflowId,
      state: 'pending',
      ...(initiatedId && { eventId: initiatedId }),
    })),
    ...pending.nexus.map(({ state, observation }) => {
      const eventId = eventIdSchema.safeParse(
        observation.scheduledEventId,
      ).data;
      return {
        kind: 'nexus' as const,
        source: 'describe' as const,
        state,
        ...(eventId && { eventId }),
      };
    }),
    ...[...timers].map(([eventId, id]) => ({
      kind: 'timer' as const,
      source: 'history' as const,
      id,
      state: 'waiting-to-fire',
      eventId,
    })),
  ];
  if (pending.workflowTask) {
    const { state, attempt } = pending.workflowTask;
    work.push({
      kind: 'workflow-task',
      source: 'describe',
      state,
      attempt,
      ...(workflowTaskEventId && { eventId: workflowTaskEventId }),
    });
  }
  return work.length
    ? { state: 'observed-pending-work', work }
    : { state: 'unknown', work: [] };
}

function explainEvents(
  sample: ReturnType<typeof emptyHistory>,
): WorkflowExplanation['events'] {
  const failures = new Map(
    observedFailures(sample).map(({ evidence, chain, timeoutType }) => [
      evidence.eventId,
      {
        ...(chain[0] && { kind: chain[0].info.type }),
        ...(timeoutType !== undefined && { timeoutType }),
      },
    ]),
  );
  const events = sample.events.filter(
    (event) =>
      failures.has(event.eventId) ||
      !event.type.startsWith('workflow-task-') ||
      event === sample.events.at(-1),
  );
  const latest = events.slice(-16);
  const start = sample.events[0];
  if (start?.type === 'workflow-execution-started' && !latest.includes(start))
    latest.unshift(start);
  return latest.map(({ eventId, eventType, eventTime, type }) => {
    const failure = failures.get(eventId);
    return {
      eventId,
      type,
      ...(eventType !== undefined && { eventType }),
      ...(eventTime && { eventTime }),
      ...(failure && { failure }),
    };
  });
}

export function installWorkflowExplain(execute: OperationExecutor['execute']) {
  return installOperation(
    workflowExplainOperation,
    async ({ execution }, context) => {
      const { request, signal } = context;
      async function read<Input extends z.ZodType, Output extends z.ZodType>(
        operation: Operation<Input, Output>,
        input: z.input<Input>,
      ) {
        const result = await execute(
          operation.descriptor.id,
          input,
          request.scope,
          request,
          {
            signal,
            timeoutMs: Math.max(1, context.deadline - Date.now()),
          },
        );
        return result.ok
          ? { ok: true as const, data: operation.output.parse(result.data) }
          : result;
      }

      async function sampleHistory(execution: WorkflowExecution) {
        let sample = emptyHistory(execution);
        let code: OperationError['code'] | undefined;
        let pages = 0;
        const seen = new Set<string>();
        do {
          const result = await read(workflowOperations.history, {
            execution,
            pageSize,
            cursor: sample.cursor,
          });
          if (!result.ok) {
            code = result.error.code;
            break;
          }
          sample = appendHistory(sample, result.data, maximumEvents);
          pages++;
          if (sample.cursor && seen.has(sample.cursor)) {
            code = 'INVALID_RESPONSE';
            break;
          }
          if (sample.cursor) seen.add(sample.cursor);
        } while (
          sample.cursor &&
          pages < maximumPages &&
          sample.events.length < maximumEvents
        );

        if (!pages && code) return { sample, history: unavailable(code) };
        const lastEventId = sample.events.at(-1)?.eventId;
        const receipt = {
          eventCount: sample.events.length,
          pages,
          ...(lastEventId && { lastEventId }),
          observedAt: sample.receiptTime ?? Date.now(),
        };
        const history: WorkflowExplanation['history'] = code
          ? { ...receipt, state: 'partial', reason: 'read-failed', code }
          : sample.truncated || sample.cursor
            ? { ...receipt, state: 'partial', reason: 'limit' }
            : sample.gaps.length || !sample.events.length
              ? { ...receipt, state: 'partial', reason: 'gap' }
              : { ...receipt, state: 'complete' };
        return { sample, history };
      }

      const described = await read(workflowOperations.describe, {
        selector: execution,
      });
      if (!described.ok) throw new TemporalOperationError(described.error);
      const workflow = described.data;
      if (referenceKey(workflow.execution) !== referenceKey(execution))
        throw new TemporalOperationError({
          code: 'INVALID_RESPONSE',
          operationId: workflowExplainOperation.descriptor.id,
          message: 'Describe returned a different Workflow execution.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      const observedAt = Date.now();
      const name = describedWorkflowTaskQueue(workflow.observation);
      const sampleQueue = async (): Promise<
        WorkflowExplanation['taskQueue']
      > => {
        if (!name) return unavailable('INVALID_RESPONSE');
        const { connectionId, namespace } = execution;
        const queue: TaskQueueReference = {
          kind: 'task-queue',
          connectionId,
          namespace,
          taskQueue: name,
          taskType: 'workflow',
        };
        const [stats, pollers] = await Promise.all([
          read(workerOperations.queueSection, { queue, section: 'statistics' }),
          read(workerOperations.queueSection, { queue, section: 'pollers' }),
        ]);
        return {
          state: 'observed',
          name,
          diagnosisInput: {
            queue: {
              kind: 'task-queue',
              connectionId,
              namespace,
              taskQueue: name,
            },
            taskType: 'workflow',
            sampleIntervalMs: 0,
          },
          observedAt: Date.now(),
          statistics: !stats.ok
            ? unavailable(stats.error.code)
            : !isTaskQueueSection(stats.data, 'statistics')
              ? unavailable('INVALID_RESPONSE')
              : stats.data.state === 'unreported'
                ? { state: 'unreported' }
                : {
                    state: 'reported',
                    approximateBacklogCount:
                      stats.data.statistics.approximateBacklogCount,
                    ...(stats.data.statistics.approximateBacklogAge && {
                      approximateBacklogAge:
                        stats.data.statistics.approximateBacklogAge,
                    }),
                  },
          recentPollers: !pollers.ok
            ? unavailable(pollers.error.code)
            : !isTaskQueueSection(pollers.data, 'pollers')
              ? unavailable('INVALID_RESPONSE')
              : { state: 'reported', count: pollers.data.pollers.length },
        };
      };
      const [{ sample, history }, taskQueue] = await Promise.all([
        sampleHistory(execution),
        sampleQueue(),
      ]);
      const { status, statusCode, workflowType } = workflow;
      const blocking = pendingWork(
        workflow,
        sample,
        history.state === 'complete',
        observedAt,
      );
      const statusSummary =
        blocking.state === 'observed-pending-work'
          ? `Workflow is ${status}. Observed ${blocking.work.length} pending work item(s).`
          : blocking.state === 'unknown'
            ? `Workflow is ${status}. The available observations do not identify a blocker.`
            : blocking.state === 'closed' &&
                (status === 'running' || status === 'paused')
              ? 'Describe and History observed different execution states.'
              : `Workflow is ${status}.`;
      const latest = sample.events.at(-1);
      const summary = latest
        ? `${statusSummary} Latest sampled event is ${latest.type} (Event ${latest.eventId}).`
        : statusSummary;
      return {
        execution,
        summary,
        workflow: {
          status,
          statusCode,
          observedAt,
          ...(workflowType !== undefined && { workflowType }),
        },
        history,
        events: explainEvents(sample),
        blocking,
        taskQueue,
      };
    },
  );
}

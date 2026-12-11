import type { z } from 'zod';
import { incidentCaptureOperation } from '../incident.js';
import type { Operation, OperationInput } from '../operation.js';
import { workerOperations } from '../operations/workers.js';
import { TemporalOperationError } from '../protocol.js';
import type { TaskQueueReference } from '../references.js';
import { isTaskQueueSection } from '../task-queue.js';
import { taskQueueDiagnosisOperation } from '../task-queue-diagnosis.js';
import { workflowOperations } from '../workflow.js';
import { installOperation } from './execute.js';
import { describedWorkflowTaskQueue } from './workflow-information.js';
import type { OperationExecutor } from './execute.js';

const captured = <Data>(data: Data) => ({ state: 'captured' as const, data });
const noQueue = { state: 'unavailable', code: 'INVALID_RESPONSE' } as const;

export function installIncidentCapture(execute: OperationExecutor['execute']) {
  return installOperation(incidentCaptureOperation, async (input, context) => {
    const { execution } = input;
    const { request, signal } = context;
    const capturedAt = Date.now();
    const read = <Input extends z.ZodType, Output extends z.ZodType>(
      operation: Operation<Input, Output>,
      parameters: OperationInput<Operation<Input, Output>>,
    ) =>
      execute(operation.descriptor.id, parameters, request.scope, request, {
        signal,
        timeoutMs: Math.max(1, context.deadline - Date.now()),
      });
    const collect = async <
      Input extends z.ZodType,
      Output extends z.ZodType,
      Data,
    >(
      operation: Operation<Input, Output>,
      parameters: OperationInput<Operation<Input, Output>>,
      project: (value: z.output<Output>) => Data,
    ) => {
      const result = await read(operation, parameters);
      if (!result.ok)
        return { state: 'unavailable' as const, code: result.error.code };
      return captured(project(operation.output.parse(result.data)));
    };

    const described = await read(workflowOperations.describe, {
      selector: execution,
    });
    if (!described.ok) throw new TemporalOperationError(described.error);
    const workflow = workflowOperations.describe.output.parse(described.data);
    const taskQueueName = describedWorkflowTaskQueue(workflow.observation);

    const collectQueues = async () => {
      if (!taskQueueName) return { taskQueue: noQueue, workers: noQueue };

      const { connectionId, namespace } = execution;
      const queue: TaskQueueReference = {
        kind: 'task-queue',
        connectionId,
        namespace,
        taskQueue: taskQueueName,
        taskType: 'workflow',
      };
      const activityQueue = { ...queue, taskType: 'activity' as const };
      const statistics = (queue: TaskQueueReference) =>
        collect(
          workerOperations.queueSection,
          { queue, section: 'statistics' },
          (report) => {
            if (!isTaskQueueSection(report, 'statistics'))
              throw new Error('Expected Task Queue statistics');
            return report.state === 'reported'
              ? { state: report.state, statistics: report.statistics }
              : { state: report.state };
          },
        );
      const pollers = (queue: TaskQueueReference) =>
        collect(
          workerOperations.queueSection,
          { queue, section: 'pollers' },
          (report) => {
            if (!isTaskQueueSection(report, 'pollers'))
              throw new Error('Expected Task Queue pollers');
            return report.pollers;
          },
        );
      // Temporal's query parser supports backslash escapes and doubled quote delimiters.
      const queueLiteral = taskQueueName
        .replaceAll('\\', '\\\\')
        .replaceAll("'", "''")
        .replaceAll('\0', '\\0');
      const [workflow, activity, workflowPollers, activityPollers, inventory] =
        await Promise.all([
          statistics(queue),
          statistics(activityQueue),
          pollers(queue),
          pollers(activityQueue),
          collect(
            workerOperations.list,
            {
              namespace,
              query: `TaskQueue = '${queueLiteral}'`,
              pageSize: 100,
            },
            ({ entries, cursor }) => ({
              entries: entries.filter(
                ({ taskQueue }) => taskQueue === taskQueueName,
              ),
              hasMore: cursor !== undefined,
            }),
          ),
        ]);
      return {
        taskQueue: captured({ name: taskQueueName, workflow, activity }),
        workers: captured({ workflowPollers, activityPollers, inventory }),
      };
    };

    const [history, queues, replayHistory, queueDiagnosis] = await Promise.all([
      collect(
        workflowOperations.exportDiagnosticHistory,
        { execution },
        (value) => value,
      ),
      collectQueues(),
      input.includeReplayHistory
        ? collect(
            workflowOperations.exportHistory,
            { execution },
            (value) => value,
          )
        : undefined,
      input.includeQueueDiagnosis
        ? taskQueueName
          ? collect(
              taskQueueDiagnosisOperation,
              {
                queue: {
                  kind: 'task-queue',
                  connectionId: execution.connectionId,
                  namespace: execution.namespace,
                  taskQueue: taskQueueName,
                },
              },
              (value) => value,
            )
          : noQueue
        : undefined,
    ]);
    return {
      version: 1 as const,
      capturedAt,
      execution,
      workflow,
      history,
      ...queues,
      ...(replayHistory && { replayHistory }),
      ...(queueDiagnosis && { queueDiagnosis }),
    };
  });
}

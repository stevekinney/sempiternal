import type { z } from 'zod';
import { doctorOperation } from '../doctor.js';
import type { Operation } from '../operation.js';
import { projectStatusOperation } from '../project-status.js';
import { taskQueueDiagnosisOperation } from '../task-queue-diagnosis.js';
import { workflowOperations } from '../workflow.js';
import { installOperation } from './execute.js';
import type { OperationExecutor } from './execute.js';

export function installProjectStatus(
  execute: OperationExecutor['execute'],
  doctorConfigured: boolean,
) {
  return installOperation(
    projectStatusOperation,
    async ({ namespace, queues, executions }, context) => {
      const startedAt = Date.now();
      const { request, signal, deadline } = context;
      async function observe<Input extends z.ZodType, Output extends z.ZodType>(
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
            timeoutMs: Math.max(1, deadline - Date.now()),
          },
        );
        const observedAt = Date.now();
        return result.ok
          ? {
              state: 'observed' as const,
              observedAt,
              data: operation.output.parse(result.data),
            }
          : {
              state: 'unavailable' as const,
              observedAt,
              code: result.error.code,
            };
      }
      const [connection, observedQueues, observedExecutions] =
        await Promise.all([
          doctorConfigured
            ? observe(doctorOperation, { namespace })
            : {
                state: 'host-configuration-required' as const,
                observedAt: Date.now(),
              },
          Promise.all(
            queues.map(async (queue) => ({
              queue,
              observation: await observe(taskQueueDiagnosisOperation, {
                queue,
              }),
            })),
          ),
          Promise.all(
            executions.map(async (execution) => {
              const observation = await observe(workflowOperations.describe, {
                selector: execution,
              });
              if (observation.state === 'unavailable')
                return { execution, observation };
              const {
                execution: described,
                status,
                workflowType,
                startTime,
                closeTime,
              } = observation.data;
              return {
                execution,
                observation: {
                  ...observation,
                  data: {
                    execution: described,
                    status,
                    workflowType,
                    startTime,
                    closeTime,
                  },
                },
              };
            }),
          ),
        ]);
      return {
        namespace,
        startedAt,
        completedAt: Date.now(),
        connection,
        queues: observedQueues,
        executions: observedExecutions,
      };
    },
  );
}

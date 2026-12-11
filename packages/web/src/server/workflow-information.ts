import { z } from 'zod';
import { inspectWorkflowStatus } from '../execution-information.js';
import proto, { type temporal } from '@temporalio/proto';
import {
  identifierSchema,
  workflowExecutionSchema,
  type WorkflowExecution,
} from '../references.js';
import { inspectPayloadsOutcome } from '../execution-outcome.js';
import { workflowUpdateSchema } from '../workflow.js';
import type { WireRecord } from '../wire.js';
import { normalizeMessage, time } from './protobuf.js';

const { WorkflowExecutionInfo } = proto.temporal.api.workflow.v1;
const { Outcome } = proto.temporal.api.update.v1;
export function information(
  namespace: string,
  connectionId: string,
  info: temporal.api.workflow.v1.IWorkflowExecutionInfo,
  observation: WireRecord,
) {
  if (!info.execution?.workflowId || !info.execution.runId)
    throw new Error('Temporal response lacked an exact execution');
  const raw = normalizeMessage(
    WorkflowExecutionInfo,
    WorkflowExecutionInfo.create(info),
  );
  return {
    execution: workflowExecutionSchema.parse({
      kind: 'workflow-execution',
      namespace,
      connectionId,
      workflowId: info.execution.workflowId,
      runId: info.execution.runId,
    }),
    ...inspectWorkflowStatus(info.status),
    workflowType: info.type?.name ?? undefined,
    startTime: time(raw.startTime),
    closeTime: time(raw.closeTime),
    observation,
  };
}

export function updateResult(
  result: temporal.api.workflowservice.v1.IUpdateWorkflowExecutionResponse,
  target: WorkflowExecution,
  updateId: string,
  observation: WireRecord,
) {
  const { workflowExecution: observed, updateId: observedUpdateId } =
    result.updateRef ?? {};
  if (
    (observed?.runId && observed.runId !== target.runId) ||
    (observed?.workflowId && observed.workflowId !== target.workflowId) ||
    (observedUpdateId && observedUpdateId !== updateId)
  )
    throw new Error(
      'Update response referenced a different Workflow execution or Update ID',
    );
  const identity = { execution: target, updateId, observation };
  const stageCode = result.stage ?? 0;
  const stage =
    stageCode === 1
      ? 'admitted'
      : stageCode === 2
        ? 'accepted'
        : stageCode === 3
          ? 'completed'
          : 'unknown';
  const outcome =
    result.outcome == null
      ? undefined
      : inspectPayloadsOutcome(
          normalizeMessage(Outcome, result.outcome),
          'success',
        );
  return workflowUpdateSchema.parse({
    ...identity,
    stage,
    ...(stage === 'unknown' ? { stageCode } : {}),
    ...(outcome === undefined ? {} : { outcome }),
  });
}

const queueFromDescription = z.object({
  workflowExecutionInfo: z
    .object({ taskQueue: identifierSchema.optional() })
    .optional(),
  executionConfig: z
    .object({
      taskQueue: z.object({ name: identifierSchema.optional() }).optional(),
    })
    .optional(),
});

export function describedWorkflowTaskQueue(observation: WireRecord) {
  const metadata = queueFromDescription.safeParse(observation).data;
  return (
    metadata?.executionConfig?.taskQueue?.name ??
    metadata?.workflowExecutionInfo?.taskQueue
  );
}

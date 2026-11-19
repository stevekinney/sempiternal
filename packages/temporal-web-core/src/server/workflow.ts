import type {
  DataConverter,
  WorkflowSerializationContext,
} from '@temporalio/common';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import Long from 'long';
import type { WorkflowExecution } from '../references.js';
import type { ReplayMetadata } from '../history.js';
import type { OperationInput } from '../operation.js';
import { base64ToBytes } from '../wire.js';
import type { WireRecord } from '../wire.js';
import { workflowOperations } from '../workflow.js';
import { scopedCall } from './connection.js';
import type { TemporalConnection } from './connection.js';
import { createPayloadEncoder, normalizePayload } from './data-converter.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';
import { normalizeMessage, time } from './protobuf.js';
import { createWorkflowHistoryOperations } from './workflow-history.js';
import { cursor } from './rpc.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
const { WorkflowExecutionInfo } = api.workflow.v1;
const operations = workflowOperations;
type StartInput = OperationInput<typeof operations.start>;
type UpdateInput = OperationInput<typeof operations.update>;
type WorkflowTarget = { namespace: string; workflowId: string };

function execution(
  identity: WorkflowTarget,
  connectionId: string,
  runId: string,
): WorkflowExecution {
  return {
    kind: 'workflow-execution',
    connectionId,
    namespace: identity.namespace,
    workflowId: identity.workflowId,
    runId,
  };
}

function workflowContext(target: WorkflowTarget): WorkflowSerializationContext {
  return {
    type: 'workflow',
    namespace: target.namespace,
    workflowId: target.workflowId,
  };
}

function information(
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
    execution: execution(
      { namespace, workflowId: info.execution.workflowId },
      connectionId,
      info.execution.runId,
    ),
    status: info.status ?? undefined,
    workflowType: info.type?.name ?? undefined,
    startTime: time(raw.startTime),
    closeTime: time(raw.closeTime),
    observation,
  };
}

function waitPolicy(waitFor?: 'accepted' | 'completed') {
  const stage = api.enums.v1.UpdateWorkflowExecutionLifecycleStage;
  return waitFor
    ? {
        lifecycleStage:
          waitFor === 'accepted'
            ? stage.UPDATE_WORKFLOW_EXECUTION_LIFECYCLE_STAGE_ACCEPTED
            : stage.UPDATE_WORKFLOW_EXECUTION_LIFECYCLE_STAGE_COMPLETED,
      }
    : undefined;
}

function updateResult(
  result: temporal.api.workflowservice.v1.IUpdateWorkflowExecutionResponse,
  target: WorkflowExecution,
  updateId: string,
  observation: WireRecord,
) {
  const stage = { 1: 'admitted', 2: 'accepted', 3: 'completed' } as const;
  if (
    result.updateRef?.workflowExecution?.runId &&
    result.updateRef.workflowExecution.runId !== target.runId
  ) {
    throw new Error(
      'Update response referenced a different Workflow execution',
    );
  }
  return {
    stage: stage[result.stage as keyof typeof stage] ?? ('unknown' as const),
    execution: target,
    updateId,
    result: result.outcome?.success?.payloads?.map(normalizePayload),
    failure: result.outcome?.failure
      ? normalizeMessage(api.failure.v1.Failure, result.outcome.failure)
      : undefined,
    observation,
  };
}

const acknowledgement = (
  observation: WireRecord = {},
  correlation?: WireRecord,
) => ({ outcome: 'accepted' as const, observation, correlation });

/** Install the explicit workflow RPC adapters for an already scoped SDK connection. */
export function createWorkflowOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  options: {
    identity: string;
    dataConverter?: DataConverter;
    historyExportMetadata?: (
      execution: WorkflowExecution,
    ) => ReplayMetadata | undefined | Promise<ReplayMetadata | undefined>;
  },
) {
  const { identity } = options;
  const encode = createPayloadEncoder(options.dataConverter);
  const call = <T>(context: CallContext, operation: () => Promise<T>) =>
    scopedCall(connection, context, operation);
  const mutate = <T>(context: CallContext, operation: () => Promise<T>) => {
    context.markDispatched();
    return call(context, operation);
  };
  const duration = (value: { seconds: string; nanos: number } | undefined) =>
    value
      ? { seconds: Long.fromString(value.seconds), nanos: value.nanos }
      : undefined;

  async function startParameters(input: StartInput) {
    const searchAttributes = input.searchAttributes
      ? {
          indexedFields: Object.fromEntries(
            Object.entries(input.searchAttributes).map(([key, value]) => [
              key,
              api.common.v1.Payload.create({
                metadata: { encoding: new TextEncoder().encode('json/plain') },
                data: new TextEncoder().encode(JSON.stringify(value)),
              }),
            ]),
          ),
        }
      : undefined;
    const conflictPolicies = {
      fail: 1,
      'use-existing': 2,
      'terminate-existing': 3,
    } as const;
    const reusePolicies = {
      'allow-duplicate': 1,
      'allow-duplicate-failed-only': 2,
      'reject-duplicate': 3,
    } as const;
    return {
      namespace: input.namespace,
      workflowId: input.workflowId,
      workflowType: { name: input.workflowType },
      taskQueue: { name: input.taskQueue },
      input: await encode(input.arguments, workflowContext(input)),
      requestId: input.requestId,
      identity,
      workflowIdConflictPolicy: input.conflictPolicy
        ? conflictPolicies[input.conflictPolicy]
        : undefined,
      workflowIdReusePolicy: input.reusePolicy
        ? reusePolicies[input.reusePolicy]
        : undefined,
      workflowExecutionTimeout: duration(input.executionTimeout),
      workflowRunTimeout: duration(input.runTimeout),
      workflowTaskTimeout: duration(input.taskTimeout),
      cronSchedule: input.cronSchedule,
      priority: input.priority,
      searchAttributes,
    };
  }

  async function updateParameters(
    target: WorkflowTarget,
    runId: string | undefined,
    input: Pick<UpdateInput, 'name' | 'updateId' | 'arguments' | 'waitFor'>,
  ) {
    return {
      namespace: target.namespace,
      workflowExecution: { workflowId: target.workflowId, runId },
      waitPolicy: waitPolicy(input.waitFor),
      request: {
        meta: { updateId: input.updateId, identity },
        input: {
          name: input.name,
          args: await encode(input.arguments, workflowContext(target)),
        },
      },
    };
  }

  return [
    installOperation(operations.describe, async ({ selector }, context) => {
      const result = await call(context, () =>
        rpc.describeWorkflowExecution({
          namespace: selector.namespace,
          execution: {
            workflowId: selector.workflowId,
            runId:
              selector.kind === 'workflow-execution'
                ? selector.runId
                : undefined,
          },
        }),
      );
      if (!result.workflowExecutionInfo)
        throw new Error(
          'Temporal describe response lacked execution information',
        );
      return information(
        selector.namespace,
        selector.connectionId,
        result.workflowExecutionInfo,
        normalizeMessage(service.DescribeWorkflowExecutionResponse, result),
      );
    }),
    installOperation(
      operations.search,
      async ({ criteria, pageSize, cursor: token }, context) => {
        const result = await call(context, () =>
          rpc.listWorkflowExecutions({
            namespace: criteria.namespace,
            query: criteria.query,
            pageSize: pageSize ?? 100,
            nextPageToken: token ? base64ToBytes(token) : undefined,
          }),
        );
        return {
          entries: (result.executions ?? []).map((info) =>
            information(
              criteria.namespace,
              context.request.scope.connectionId,
              info,
              normalizeMessage(
                WorkflowExecutionInfo,
                WorkflowExecutionInfo.create(info),
              ),
            ),
          ),
          cursor: cursor(result.nextPageToken),
        };
      },
    ),
    installOperation(operations.count, async ({ criteria }, context) => {
      const result = await call(context, () =>
        rpc.countWorkflowExecutions({
          namespace: criteria.namespace,
          query: criteria.query,
        }),
      );
      return {
        count: result.count?.toString() ?? '0',
        observation: normalizeMessage(
          service.CountWorkflowExecutionsResponse,
          result,
        ),
      };
    }),
    installOperation(operations.start, async (input, context) => {
      const request = await startParameters(input);
      const result = await mutate(context, () =>
        rpc.startWorkflowExecution(request),
      );
      return {
        ...acknowledgement(
          normalizeMessage(service.StartWorkflowExecutionResponse, result),
          { requestId: input.requestId },
        ),
        execution: execution(
          input,
          context.request.scope.connectionId,
          result.runId,
        ),
      };
    }),
    installOperation(operations.signalWithStart, async (input, context) => {
      const request = {
        ...(await startParameters(input)),
        signalName: input.signalName,
        signalInput: await encode(
          input.signalArguments,
          workflowContext(input),
        ),
      };
      const result = await mutate(context, () =>
        rpc.signalWithStartWorkflowExecution(request),
      );
      return {
        ...acknowledgement(
          normalizeMessage(
            service.SignalWithStartWorkflowExecutionResponse,
            result,
          ),
          { requestId: input.requestId },
        ),
        execution: execution(
          input,
          context.request.scope.connectionId,
          result.runId,
        ),
      };
    }),
    installOperation(operations.query, async (input, context) => {
      const queryArgs = await encode(
        input.arguments,
        workflowContext(input.execution),
      );
      const result = await call(context, () =>
        rpc.queryWorkflow({
          namespace: input.execution.namespace,
          execution: input.execution,
          query: { queryType: input.name, queryArgs },
        }),
      );
      return {
        result: result.queryResult?.payloads?.map(normalizePayload) ?? [],
        observation: normalizeMessage(service.QueryWorkflowResponse, result),
      };
    }),
    installOperation(operations.signal, async (input, context) => {
      const payloads = await encode(
        input.arguments,
        workflowContext(input.execution),
      );
      const result = await mutate(context, () =>
        rpc.signalWorkflowExecution({
          namespace: input.execution.namespace,
          workflowExecution: input.execution,
          requestId: input.requestId,
          signalName: input.name,
          input: payloads,
          identity,
        }),
      );
      return acknowledgement(
        normalizeMessage(service.SignalWorkflowExecutionResponse, result),
        { requestId: input.requestId },
      );
    }),
    installOperation(operations.update, async (input, context) => {
      const request = await updateParameters(
        input.execution,
        input.execution.runId,
        input,
      );
      const result = await mutate(context, () =>
        rpc.updateWorkflowExecution(request),
      );
      return updateResult(
        result,
        input.execution,
        input.updateId,
        normalizeMessage(service.UpdateWorkflowExecutionResponse, result),
      );
    }),
    installOperation(operations.updateWithStart, async (input, context) => {
      const startWorkflow = await startParameters(input);
      const updateWorkflow = await updateParameters(
        input,
        undefined,
        input.update,
      );
      const response = await mutate(context, () =>
        rpc.executeMultiOperation({
          namespace: input.namespace,
          operations: [{ startWorkflow }, { updateWorkflow }],
        }),
      );
      const start = response.responses?.[0]?.startWorkflow;
      const update = response.responses?.[1]?.updateWorkflow;
      if (!start?.runId || !update)
        throw new Error('Update-with-Start response was incomplete');
      return updateResult(
        update,
        execution(input, context.request.scope.connectionId, start.runId),
        input.update.updateId,
        normalizeMessage(service.ExecuteMultiOperationResponse, response),
      );
    }),
    installOperation(operations.pollUpdate, async (input, context) => {
      const result = await call(context, () =>
        rpc.pollWorkflowExecutionUpdate({
          namespace: input.execution.namespace,
          identity,
          updateRef: {
            workflowExecution: input.execution,
            updateId: input.updateId,
          },
          waitPolicy: waitPolicy(input.waitFor),
        }),
      );
      return updateResult(
        result,
        input.execution,
        input.updateId,
        normalizeMessage(service.PollWorkflowExecutionUpdateResponse, result),
      );
    }),
    installOperation(
      operations.requestCancellation,
      async ({ execution: target, requestId, reason }, context) => {
        await mutate(context, () =>
          rpc.requestCancelWorkflowExecution({
            namespace: target.namespace,
            workflowExecution: target,
            identity,
            requestId,
            reason,
          }),
        );
        return acknowledgement({}, { requestId });
      },
    ),
    installOperation(
      operations.terminate,
      async ({ execution: target, reason, details }, context) => {
        const payloads = details
          ? await encode(details, workflowContext(target))
          : undefined;
        await mutate(context, () =>
          rpc.terminateWorkflowExecution({
            namespace: target.namespace,
            workflowExecution: target,
            identity,
            reason,
            details: payloads,
          }),
        );
        return acknowledgement();
      },
    ),
    ...createWorkflowHistoryOperations(
      { connection, workflowService: rpc },
      identity,
      options.historyExportMetadata,
    ),
  ];
}

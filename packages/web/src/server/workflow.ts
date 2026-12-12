import { createApplicationInputValidation } from './application-manifest.js';
import type { ApplicationManifest } from '../application-manifest.js';
import { inspectWorkflowStatus } from '../execution-information.js';
import type {
  DataConverter,
  WorkflowSerializationContext,
} from '@temporalio/common';
import proto from '@temporalio/proto';
import Long from 'long';
import { inspectVisibilityCount } from '../visibility.js';
import { inspectVersioningOverride } from '../versioning.js';
import type { WorkflowExecution } from '../references.js';
import type { ReplayMetadata } from '../history.js';
import type { OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import { base64ToBytes, wireRecordSchema } from '../wire.js';
import type { WireRecord } from '../wire.js';
import { workflowOperations } from '../workflow.js';
import { scopedCall } from './connection.js';
import type { TemporalConnection } from './connection.js';
import { createPayloadEncoder, normalizePayload } from './data-converter.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';
import { normalizeMessage } from './protobuf.js';
import { createWorkflowHistoryOperations } from './workflow-history.js';
import { cursor } from './rpc.js';
import { information, updateResult } from './workflow-information.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
const { WorkflowExecutionInfo } = api.workflow.v1;
const queryRejection = {
  closed: api.enums.v1.QueryRejectCondition.QUERY_REJECT_CONDITION_NOT_OPEN,
  'not-completed-cleanly':
    api.enums.v1.QueryRejectCondition
      .QUERY_REJECT_CONDITION_NOT_COMPLETED_CLEANLY,
};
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

const acknowledgement = (
  observation: WireRecord = {},
  correlation?: WireRecord,
) => ({ outcome: 'accepted' as const, observation, correlation });

/** Install the explicit workflow RPC adapters for an already scoped SDK connection. */
export function createWorkflowOperations(
  temporal: TemporalConnection,
  options: {
    identity: string;
    applicationManifest?: ApplicationManifest;
    dataConverter?: DataConverter;
    historyExportMetadata?: (
      execution: WorkflowExecution,
    ) => ReplayMetadata | undefined | Promise<ReplayMetadata | undefined>;
  },
) {
  const { connection, workflowService: rpc } = temporal;
  const { identity, applicationManifest } = options;
  const validate = applicationManifest
    ? createApplicationInputValidation(temporal, applicationManifest)
    : undefined;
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
    ...(validate ? [validate.discovery] : []),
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
      const observation = normalizeMessage(
        service.DescribeWorkflowExecutionResponse,
        result,
      );
      const info = wireRecordSchema.parse(observation.workflowExecutionInfo);
      const versioning = wireRecordSchema.parse(info.versioningInfo ?? {});
      return {
        ...information(
          selector.namespace,
          selector.connectionId,
          result.workflowExecutionInfo,
          observation,
        ),
        versioningOverride: inspectVersioningOverride(
          versioning.versioningOverride,
        ),
      };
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
      return inspectVisibilityCount(
        normalizeMessage(service.CountWorkflowExecutionsResponse, result),
      );
    }),
    installOperation(operations.start, async (input, context) => {
      await validate?.start(input);
      const request = await startParameters(input);
      const result = await mutate(context, () =>
        rpc.startWorkflowExecution(request),
      );
      return {
        ...acknowledgement(
          normalizeMessage(service.StartWorkflowExecutionResponse, result),
          { requestId: input.requestId },
        ),
        disposition: result.started
          ? ('started' as const)
          : ('reused' as const),
        firstExecutionRunId: result.firstExecutionRunId || undefined,
        execution: execution(
          input,
          context.request.scope.connectionId,
          result.runId,
        ),
      };
    }),
    installOperation(operations.signalWithStart, async (input, context) => {
      await validate?.signalWithStart(input);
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
        disposition: result.started
          ? ('started' as const)
          : ('signaled-existing' as const),
        firstExecutionRunId: result.firstExecutionRunId || undefined,
        execution: execution(
          input,
          context.request.scope.connectionId,
          result.runId,
        ),
      };
    }),
    installOperation(operations.query, async (input, context) => {
      await validate?.existing('query', input, context);
      const queryArgs = await encode(
        input.arguments,
        workflowContext(input.execution),
      );
      const result = await call(context, () =>
        rpc.queryWorkflow({
          namespace: input.execution.namespace,
          execution: input.execution,
          query: { queryType: input.name, queryArgs },
          queryRejectCondition:
            input.rejectWhen && queryRejection[input.rejectWhen],
        }),
      );
      if (result.queryRejected) {
        if (result.queryResult)
          throw new Error('Query response contains a result and rejection');
        throw new TemporalOperationError({
          code: 'CONFLICT',
          operationId: operations.query.descriptor.id,
          message: 'The Workflow status rejected the Query.',
          details:
            result.queryRejected.status == null
              ? undefined
              : inspectWorkflowStatus(result.queryRejected.status),
          retry: 'do-not-retry',
          outcome: 'rejected',
        });
      }
      return {
        result: result.queryResult?.payloads?.map(normalizePayload) ?? [],
        observation: normalizeMessage(service.QueryWorkflowResponse, result),
      };
    }),
    installOperation(operations.signal, async (input, context) => {
      await validate?.existing('signal', input, context);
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
      await validate?.existing('update', input, context);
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
      await validate?.updateWithStart(input);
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
      if (response.responses?.length !== 2 || !start?.runId || !update)
        throw new Error(
          'Update-with-Start requires a start response followed by an update response',
        );
      const target = execution(
        input,
        context.request.scope.connectionId,
        start.runId,
      );
      return {
        start: {
          ...acknowledgement(
            normalizeMessage(service.StartWorkflowExecutionResponse, start),
            { requestId: input.requestId },
          ),
          execution: target,
          disposition: start.started
            ? ('started' as const)
            : ('reused' as const),
          firstExecutionRunId: start.firstExecutionRunId || undefined,
        },
        update: updateResult(
          update,
          target,
          input.update.updateId,
          normalizeMessage(service.UpdateWorkflowExecutionResponse, update),
        ),
        observation: normalizeMessage(
          service.ExecuteMultiOperationResponse,
          response,
        ),
      };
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

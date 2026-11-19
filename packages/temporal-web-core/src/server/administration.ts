import type { Connection, Client } from '@temporalio/client';
import type { DataConverter } from '@temporalio/common';
import proto from '@temporalio/proto';
import { activityOperations } from '../operations/activities.js';
import {
  batchOperations as batch,
  namespaceOperations as namespace,
  scheduleOperations as schedule,
} from '../operations/administration.js';
import type { OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import { workflowOperations } from '../workflow.js';
import { createPayloadEncoder } from './data-converter.js';
import { normalizeMessage } from './protobuf.js';
import {
  accepted,
  createRpcAdapters,
  cursor,
  toDuration,
  token,
} from './rpc.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
const operator = api.operatorservice.v1;
const overlapPolicies = {
  skip: 1,
  'buffer-one': 2,
  'buffer-all': 3,
  'cancel-other': 4,
  'terminate-other': 5,
  'allow-all': 6,
} as const;
type AdministrationConnection = Pick<Client, 'workflowService'> & {
  connection: Pick<
    Connection,
    'operatorService' | 'withDeadline' | 'withAbortSignal'
  >;
};

export function createAdministrationOperations(
  { connection, workflowService: rpc }: AdministrationConnection,
  options: {
    identity: string;
    dataConverter?: DataConverter;
  },
) {
  const { read, page, command } = createRpcAdapters(connection);
  const { identity } = options;
  const encode = createPayloadEncoder(options.dataConverter);

  async function definition(input: OperationInput<typeof schedule.create>) {
    const {
      workflow,
      cron,
      intervals,
      timezone,
      overlap,
      catchupWindow,
      pauseOnFailure,
      paused,
      notes,
    } = input.definition;
    return {
      spec: {
        cronString: cron,
        interval: intervals?.map((item) => ({
          interval: toDuration(item.every),
          phase: toDuration(item.offset),
        })),
        timezoneName: timezone,
      },
      policies: {
        overlapPolicy: overlap ? overlapPolicies[overlap] : undefined,
        catchupWindow: toDuration(catchupWindow),
        pauseOnFailure,
      },
      state: { paused, notes },
      action: {
        startWorkflow: {
          workflowId: workflow.workflowId,
          workflowType: { name: workflow.workflowType },
          taskQueue: { name: workflow.taskQueue },
          input: await encode(workflow.arguments, {
            type: 'workflow',
            namespace: input.namespace,
            workflowId: workflow.workflowId,
          }),
          workflowExecutionTimeout: toDuration(workflow.executionTimeout),
        },
      },
    };
  }

  return [
    read(namespace.describe, async (input) =>
      normalizeMessage(
        service.DescribeNamespaceResponse,
        await rpc.describeNamespace(input),
      ),
    ),
    page(namespace.list, async ({ pageSize, cursor: continuation }) => {
      const response = await rpc.listNamespaces({
        pageSize,
        nextPageToken: token(continuation),
      });
      const schema = service.DescribeNamespaceResponse;
      return {
        entries: response.namespaces.map((entry) =>
          normalizeMessage(schema, schema.create(entry)),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(service.ListNamespacesResponse, response),
      };
    }),
    read(namespace.searchAttributeSchema, async (input) =>
      normalizeMessage(
        operator.ListSearchAttributesResponse,
        await connection.operatorService.listSearchAttributes(input),
      ),
    ),
    command(namespace.register, async ({ retention, ...input }, _, send) =>
      accepted(
        normalizeMessage(
          service.RegisterNamespaceResponse,
          await send(() =>
            rpc.registerNamespace({
              ...input,
              workflowExecutionRetentionPeriod: toDuration(retention),
            }),
          ),
        ),
      ),
    ),
    command(namespace.update, async ({ namespace, ...updateInfo }, _, send) =>
      accepted(
        normalizeMessage(
          service.UpdateNamespaceResponse,
          await send(() => rpc.updateNamespace({ namespace, updateInfo })),
        ),
      ),
    ),
    page(
      namespace.archivedExecutions,
      async ({ cursor: continuation, ...input }) => {
        const response = await rpc.listArchivedWorkflowExecutions({
          ...input,
          nextPageToken: token(continuation),
        });
        const schema = api.workflow.v1.WorkflowExecutionInfo;
        return {
          entries: response.executions.map((entry) =>
            normalizeMessage(schema, schema.create(entry)),
          ),
          cursor: cursor(response.nextPageToken),
          observation: { source: 'archival' },
        };
      },
    ),
    command(
      namespace.addSearchAttributes,
      async ({ namespace, attributes }, _, send) => {
        const searchType = api.enums.v1.IndexedValueType;
        const types = {
          text: searchType.INDEXED_VALUE_TYPE_TEXT,
          keyword: searchType.INDEXED_VALUE_TYPE_KEYWORD,
          integer: searchType.INDEXED_VALUE_TYPE_INT,
          double: searchType.INDEXED_VALUE_TYPE_DOUBLE,
          boolean: searchType.INDEXED_VALUE_TYPE_BOOL,
          datetime: searchType.INDEXED_VALUE_TYPE_DATETIME,
          'keyword-list': searchType.INDEXED_VALUE_TYPE_KEYWORD_LIST,
        };
        const response = await send(() =>
          connection.operatorService.addSearchAttributes({
            namespace,
            searchAttributes: Object.fromEntries(
              Object.entries(attributes).map(([key, value]) => [
                key,
                types[value],
              ]),
            ),
          }),
        );
        return accepted(
          normalizeMessage(operator.AddSearchAttributesResponse, response),
        );
      },
    ),
    command(
      namespace.removeSearchAttributes,
      async ({ namespace, attributes }, _, send) =>
        accepted(
          normalizeMessage(
            operator.RemoveSearchAttributesResponse,
            await send(() =>
              connection.operatorService.removeSearchAttributes({
                namespace,
                searchAttributes: attributes,
              }),
            ),
          ),
        ),
    ),
    command(namespace.delete, async ({ namespace, delay }, _, send) =>
      accepted(
        normalizeMessage(
          operator.DeleteNamespaceResponse,
          await send(() =>
            connection.operatorService.deleteNamespace({
              namespace,
              namespaceDeleteDelay: toDuration(delay),
            }),
          ),
        ),
      ),
    ),
    read(namespace.rule, async (input) =>
      normalizeMessage(
        service.DescribeWorkflowRuleResponse,
        await rpc.describeWorkflowRule(input),
      ),
    ),
    read(namespace.listRules, async ({ namespace, cursor }) =>
      normalizeMessage(
        service.ListWorkflowRulesResponse,
        await rpc.listWorkflowRules({
          namespace,
          nextPageToken: token(cursor),
        }),
      ),
    ),
    read(namespace.systemInformation, async () =>
      normalizeMessage(
        service.GetSystemInfoResponse,
        await rpc.getSystemInfo({}),
      ),
    ),
    read(schedule.describe, async (input) =>
      normalizeMessage(
        service.DescribeScheduleResponse,
        await rpc.describeSchedule(input),
      ),
    ),
    read(schedule.count, async (input) =>
      normalizeMessage(
        service.CountSchedulesResponse,
        await rpc.countSchedules(input),
      ),
    ),
    page(
      schedule.list,
      async ({ namespace, query, pageSize, cursor: continuation }) => {
        const response = await rpc.listSchedules({
          namespace,
          query,
          maximumPageSize: pageSize,
          nextPageToken: token(continuation),
        });
        const schema = api.schedule.v1.ScheduleListEntry;
        return {
          entries: response.schedules.map((entry) =>
            normalizeMessage(schema, schema.create(entry)),
          ),
          cursor: cursor(response.nextPageToken),
          observation: normalizeMessage(
            service.ListSchedulesResponse,
            response,
          ),
        };
      },
    ),
    command(schedule.create, async (input, _, send) => {
      const schedule = await definition(input);
      const response = await send(() =>
        rpc.createSchedule({
          namespace: input.namespace,
          scheduleId: input.scheduleId,
          requestId: input.requestId,
          identity,
          schedule,
        }),
      );
      return accepted(
        normalizeMessage(service.CreateScheduleResponse, response),
        input.requestId,
      );
    }),
    command(schedule.update, async (input, _, send) => {
      const schedule = await definition(input);
      const response = await send(() =>
        rpc.updateSchedule({
          namespace: input.namespace,
          scheduleId: input.scheduleId,
          requestId: input.requestId,
          identity,
          schedule,
          conflictToken: token(input.conflictToken),
        }),
      );
      return accepted(
        normalizeMessage(service.UpdateScheduleResponse, response),
        input.requestId,
      );
    }),
    command(schedule.delete, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.DeleteScheduleResponse,
          await send(() => rpc.deleteSchedule({ ...input, identity })),
        ),
      ),
    ),
    command(schedule.patch, async ({ change, ...input }, _, send) => {
      const patch = {
        pause: change.type === 'pause' ? change.note : undefined,
        unpause: change.type === 'resume' ? change.note : undefined,
        triggerImmediately:
          change.type === 'trigger'
            ? {
                overlapPolicy: change.overlap
                  ? overlapPolicies[change.overlap]
                  : undefined,
              }
            : undefined,
        backfillRequest:
          change.type === 'backfill'
            ? change.windows.map(({ start, end, overlap }) => ({
                startTime: toDuration(start),
                endTime: toDuration(end),
                overlapPolicy: overlap ? overlapPolicies[overlap] : undefined,
              }))
            : undefined,
      };
      return accepted(
        normalizeMessage(
          service.PatchScheduleResponse,
          await send(() => rpc.patchSchedule({ ...input, identity, patch })),
        ),
        input.requestId,
      );
    }),
    read(batch.describe, async (input) =>
      normalizeMessage(
        service.DescribeBatchOperationResponse,
        await rpc.describeBatchOperation(input),
      ),
    ),
    page(batch.list, async ({ cursor: continuation, ...input }) => {
      const response = await rpc.listBatchOperations({
        ...input,
        nextPageToken: token(continuation),
      });
      const schema = api.batch.v1.BatchOperationInfo;
      return {
        entries: response.operationInfo.map((entry) =>
          normalizeMessage(schema, schema.create(entry)),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(
          service.ListBatchOperationsResponse,
          response,
        ),
      };
    }),
    command(
      batch.start,
      async ({ target, action, ...input }, context, send) => {
        const activityBatch =
          target.type === 'exact-activities' ||
          target.type === 'activity-query';
        const activityCommands = {
          cancel: activityOperations.requestCancellation,
          terminate: activityOperations.terminate,
          delete: activityOperations.delete,
        };
        const workflowCommands = {
          cancel: workflowOperations.requestCancellation,
          terminate: workflowOperations.terminate,
          delete: batch.start,
        };
        if ('executions' in target) {
          for (const execution of target.executions) {
            if (
              execution.namespace !== input.namespace ||
              execution.connectionId !== context.request.scope.connectionId
            ) {
              throw new TemporalOperationError({
                operationId: batch.start.descriptor.id,
                code: 'INVALID_INPUT',
                message:
                  'Batch targets must share the authorized namespace and connection.',
                retry: 'do-not-retry',
                outcome: 'not-dispatched',
              });
            }
            const executionOperation = activityBatch
              ? activityCommands[action]
              : workflowCommands[action];
            await context.checkAuthorization(
              executionOperation.descriptor,
              execution,
              { execution, action, ...input },
            );
          }
        }
        const details = { identity, reason: input.reason };
        const activityFields = {
          cancel: { cancelActivitiesOperation: details },
          terminate: { terminateActivitiesOperation: details },
          delete: { deleteActivitiesOperation: { identity } },
        };
        const workflowFields = {
          cancel: { cancellationOperation: { identity } },
          terminate: { terminationOperation: { identity } },
          delete: { deletionOperation: { identity } },
        };
        const response = await send(async () => {
          const request = {
            ...input,
            ...(activityBatch
              ? activityFields[action]
              : workflowFields[action]),
            visibilityQuery: 'query' in target ? target.query : undefined,
            targetExecutions:
              'executions' in target
                ? target.executions.map((execution) => ({
                    type:
                      execution.kind === 'activity-execution'
                        ? api.enums.v1.ExecutionType.EXECUTION_TYPE_ACTIVITY
                        : api.enums.v1.ExecutionType.EXECUTION_TYPE_WORKFLOW,
                    businessId:
                      execution.kind === 'activity-execution'
                        ? execution.activityId
                        : execution.workflowId,
                    runId: execution.runId,
                  }))
                : undefined,
          };
          try {
            return await rpc.startBatchOperation(request);
          } catch (error) {
            if (
              activityBatch &&
              error &&
              typeof error === 'object' &&
              'code' in error &&
              error.code === 3 &&
              'details' in error &&
              typeof error.details === 'string' &&
              /^The operation type \*workflowservice\.StartBatchOperationRequest_(Cancel|Terminate|Delete)ActivitiesOperation is not supported for this namespace$/.test(
                error.details,
              )
            ) {
              throw new TemporalOperationError({
                code: 'DISABLED',
                operationId: batch.start.descriptor.id,
                message:
                  'Standalone Activity batch commands are disabled in this namespace.',
                grpcCode: 3,
                retry: 'do-not-retry',
                outcome: 'rejected',
              });
            }
            throw error;
          }
        });
        return accepted(
          normalizeMessage(service.StartBatchOperationResponse, response),
        );
      },
    ),
    command(batch.stop, async (input, _, send) =>
      accepted(
        normalizeMessage(
          service.StopBatchOperationResponse,
          await send(() => rpc.stopBatchOperation({ ...input, identity })),
        ),
      ),
    ),
  ];
}

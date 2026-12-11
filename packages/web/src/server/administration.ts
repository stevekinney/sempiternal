import {
  inspectClusterInformation,
  inspectHealth,
  inspectSystemInformation,
  inspectNamespace,
} from '../administration-information.js';
import { inspectScheduleSummary } from '../schedule-information.js';
import { information } from './workflow-information.js';
import { inspectScheduleDescription } from '../schedule-information.js';
import { inspectVisibilityCount } from '../visibility.js';
import type { Connection, Client } from '@temporalio/client';
import type { DataConverter } from '@temporalio/common';
import proto from '@temporalio/proto';
import {
  namespaceOperations as namespace,
  scheduleOperations as schedule,
} from '../operations/administration.js';
import type { OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import { createBatchOperations } from './batch.js';
import { createPayloadEncoder } from './data-converter.js';
import { normalizeMessage } from './protobuf.js';
import { createWorkflowRuleOperations } from './workflow-rules.js';
import {
  inspectSearchAttributeTypes,
  searchAttributeTypeCodes,
} from './search-attribute-types.js';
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
const archivalStates = {
  enabled: api.enums.v1.ArchivalState.ARCHIVAL_STATE_ENABLED,
  disabled: api.enums.v1.ArchivalState.ARCHIVAL_STATE_DISABLED,
};
const unavailableArchival = new Set([
  'Cluster is not configured for visibility archival.',
  'Cluster is not configured for reading archived visibility records.',
  'Namespace is not configured for visibility archival.',
]);
function archivalConfiguration({
  historyArchival,
  visibilityArchival,
}: Pick<
  OperationInput<typeof namespace.register>,
  'historyArchival' | 'visibilityArchival'
>) {
  return {
    historyArchivalState: historyArchival
      ? archivalStates[historyArchival.state]
      : undefined,
    historyArchivalUri:
      historyArchival?.state === 'enabled' ? historyArchival.uri : undefined,
    visibilityArchivalState: visibilityArchival
      ? archivalStates[visibilityArchival.state]
      : undefined,
    visibilityArchivalUri:
      visibilityArchival?.state === 'enabled'
        ? visibilityArchival.uri
        : undefined,
  };
}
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
  > &
    Partial<Pick<Connection, 'healthService'>>;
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
      inspectNamespace(
        normalizeMessage(
          service.DescribeNamespaceResponse,
          await rpc.describeNamespace(input),
        ),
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
          inspectNamespace(normalizeMessage(schema, schema.create(entry))),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(service.ListNamespacesResponse, response),
      };
    }),
    read(namespace.searchAttributeSchema, async (input) => {
      const observation = normalizeMessage(
        operator.ListSearchAttributesResponse,
        await connection.operatorService.listSearchAttributes(input),
      );
      return namespace.searchAttributeSchema.output.parse({
        systemAttributes: inspectSearchAttributeTypes(
          observation.systemAttributes,
        ),
        customAttributes: inspectSearchAttributeTypes(
          observation.customAttributes,
        ),
        storageSchema: observation.storageSchema ?? {},
        observation,
      });
    }),
    command(
      namespace.register,
      async (
        { retention, historyArchival, visibilityArchival, ...input },
        _,
        send,
      ) =>
        accepted(
          normalizeMessage(
            service.RegisterNamespaceResponse,
            await send(() =>
              rpc.registerNamespace({
                ...input,
                ...archivalConfiguration({
                  historyArchival,
                  visibilityArchival,
                }),
                workflowExecutionRetentionPeriod: toDuration(retention),
              }),
            ),
          ),
        ),
    ),
    command(
      namespace.update,
      async (
        {
          namespace,
          historyArchival,
          visibilityArchival,
          retention,
          ...updateInfo
        },
        _,
        send,
      ) =>
        accepted(
          normalizeMessage(
            service.UpdateNamespaceResponse,
            await send(() =>
              rpc.updateNamespace({
                namespace,
                updateInfo,
                config:
                  historyArchival || visibilityArchival || retention
                    ? {
                        ...archivalConfiguration({
                          historyArchival,
                          visibilityArchival,
                        }),
                        workflowExecutionRetentionTtl: toDuration(retention),
                      }
                    : undefined,
              }),
            ),
          ),
        ),
    ),
    page(
      namespace.archivedExecutions,
      async ({ cursor: continuation, ...input }, context) => {
        const response = await rpc
          .listArchivedWorkflowExecutions({
            ...input,
            nextPageToken: token(continuation),
          })
          .catch((error: unknown) => {
            if (
              error &&
              typeof error === 'object' &&
              'code' in error &&
              error.code === 3 &&
              'details' in error &&
              typeof error.details === 'string' &&
              unavailableArchival.has(error.details)
            ) {
              throw new TemporalOperationError({
                code: 'DISABLED',
                operationId: namespace.archivedExecutions.descriptor.id,
                message:
                  'Archived Visibility is disabled for this namespace or cluster.',
                grpcCode: 3,
                outcome: 'rejected',
                retry: 'do-not-retry',
              });
            }
            throw error;
          });
        const schema = api.workflow.v1.WorkflowExecutionInfo;
        return {
          entries: response.executions.map((entry) =>
            information(
              input.namespace,
              context.request.scope.connectionId,
              entry,
              normalizeMessage(schema, schema.create(entry)),
            ),
          ),
          cursor: cursor(response.nextPageToken),
          observation: { source: 'archival' },
        };
      },
    ),
    command(
      namespace.addSearchAttributes,
      async ({ namespace, attributes }, _, send) => {
        const response = await send(() =>
          connection.operatorService.addSearchAttributes({
            namespace,
            searchAttributes: Object.fromEntries(
              Object.entries(attributes).map(([key, value]) => [
                key,
                searchAttributeTypeCodes[value],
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
    ...createWorkflowRuleOperations(
      { connection, workflowService: rpc },
      identity,
    ),
    read(namespace.systemInformation, async () =>
      inspectSystemInformation(
        normalizeMessage(
          service.GetSystemInfoResponse,
          await rpc.getSystemInfo({}),
        ),
      ),
    ),
    read(namespace.clusterInformation, async () =>
      inspectClusterInformation(
        normalizeMessage(
          service.GetClusterInfoResponse,
          await rpc.getClusterInfo({}),
        ),
      ),
    ),
    read(namespace.health, async () => {
      if (!connection.healthService)
        throw new TemporalOperationError({
          operationId: namespace.health.descriptor.id,
          code: 'UNSUPPORTED',
          message:
            'The SDK connection does not expose the gRPC health service.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      return inspectHealth(
        (await connection.healthService.check({ service: '' })).status,
      );
    }),
    read(namespace.indexSearchAttributeSchema, async () => {
      const observation = normalizeMessage(
        service.GetSearchAttributesResponse,
        await rpc.getSearchAttributes({}),
      );
      return namespace.indexSearchAttributeSchema.output.parse({
        keys: inspectSearchAttributeTypes(observation.keys),
        observation,
      });
    }),
    read(schedule.matchingTimes, async ({ start, end, ...input }) => {
      const response = await rpc.listScheduleMatchingTimes({
        ...input,
        startTime: toDuration(start),
        endTime: toDuration(end),
      });
      return {
        times: response.startTime.map((time) => ({
          seconds: time.seconds?.toString() ?? '0',
          nanos: time.nanos ?? 0,
        })),
        observation: normalizeMessage(
          service.ListScheduleMatchingTimesResponse,
          response,
        ),
      };
    }),
    read(schedule.describe, async (input) => {
      const observation = normalizeMessage(
        service.DescribeScheduleResponse,
        await rpc.describeSchedule(input),
      );
      return inspectScheduleDescription(observation);
    }),
    read(schedule.count, async (input) =>
      inspectVisibilityCount(
        normalizeMessage(
          service.CountSchedulesResponse,
          await rpc.countSchedules(input),
        ),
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
            inspectScheduleSummary(
              normalizeMessage(schema, schema.create(entry)),
            ),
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
    ...createBatchOperations(
      { connection, workflowService: rpc },
      identity,
      encode,
    ),
  ];
}

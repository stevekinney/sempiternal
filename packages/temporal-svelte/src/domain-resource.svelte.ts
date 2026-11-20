import {
  activityOperations,
  batchOperations,
  scheduleOperations,
  deploymentOperations,
  nexusOperations,
  referenceKey,
  readTaskQueueSection,
  TemporalOperationError,
  workerOperations,
  workflowOperations,
} from 'temporal-gateway';
import type {
  MessageInput,
  OperationError,
  OperationInput,
  OperationOutput,
  OperationTransport,
  TaskQueueReference,
  TaskQueueSection,
  WorkflowSelector,
} from 'temporal-gateway';
import { untrack } from 'svelte';
import { createCommandTracker } from './commands.svelte.js';
import { createReadResource } from './read-resource.svelte.js';
import type {
  ReadResourceOptions,
  ResourceResult,
} from './read-resource.svelte.js';

type TransportGetter = () => OperationTransport;
type Target<Details> = { transport: OperationTransport; details: Details };

function scopedKey(transport: OperationTransport, namespace = '') {
  return JSON.stringify([
    transport.context.connectionId,
    transport.context.authorizationKey,
    namespace,
  ]);
}
function keyed<Details>(target: Target<Details>) {
  return JSON.stringify([scopedKey(target.transport), target.details]);
}

type DomainOptions<Details, Data> = {
  transport: TransportGetter;
  readTarget: () => Details;
  initial?: ResourceResult<Data>;
  freshness?: ReadResourceOptions<Target<Details>, Data>['freshness'];
};

/** Read a Worker instance by its server-issued key. */
export function createWorkerResource(
  options: DomainOptions<
    { namespace: string; workerInstanceKey: string },
    OperationOutput<typeof workerOperations.describe>
  >,
) {
  return createReadResource({
    ...options,
    operationId: workerOperations.describe.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(workerOperations.describe, details, { signal }),
  });
}

/** Read current/ramping Worker Deployment state independently from execution routing. */
export function createDeploymentResource(
  options: DomainOptions<
    { namespace: string; deployment: string },
    OperationOutput<typeof deploymentOperations.describe>
  >,
) {
  return createReadResource({
    ...options,
    operationId: deploymentOperations.describe.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(deploymentOperations.describe, details, { signal }),
  });
}

export function createStandaloneActivityResource(
  options: DomainOptions<
    { namespace: string; activityId: string; runId: string },
    OperationOutput<typeof activityOperations.describe>
  >,
) {
  return createReadResource({
    ...options,
    operationId: activityOperations.describe.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(
        activityOperations.describe,
        { ...details, includeOutcome: true },
        { signal },
      ),
  });
}

/** Read an endpoint registry record by its server-issued endpoint ID. */
export function createNexusEndpointResource(
  options: DomainOptions<
    OperationInput<typeof nexusOperations.describeEndpoint>,
    OperationOutput<typeof nexusOperations.describeEndpoint>
  >,
) {
  return createReadResource({
    ...options,
    operationId: nexusOperations.describeEndpoint.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport }) => scopedKey(transport),
    read: ({ transport, details }, signal) =>
      transport.execute(nexusOperations.describeEndpoint, details, { signal }),
  });
}

/** Read a Nexus operation attached to a scheduled event in the caller's exact run. */
export function createAttachedNexusResource(
  options: DomainOptions<
    OperationInput<typeof nexusOperations.attached>,
    OperationOutput<typeof nexusOperations.attached>
  >,
) {
  return createReadResource({
    ...options,
    operationId: nexusOperations.attached.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: ({ transport, details }) =>
      JSON.stringify([
        scopedKey(transport, details.execution.namespace),
        referenceKey(details.execution),
        details.scheduledEventId,
      ]),
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.execution.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(nexusOperations.attached, details, { signal }),
  });
}

/** Read a standalone Nexus execution and its recorded result when available. */
export function createStandaloneNexusResource(
  options: DomainOptions<
    { namespace: string; operationId: string; runId: string },
    OperationOutput<typeof nexusOperations.describe>
  >,
) {
  return createReadResource({
    ...options,
    operationId: nexusOperations.describe.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(
        nexusOperations.describe,
        { ...details, includeOutcome: true },
        { signal },
      ),
  });
}

export function createScheduleResource(
  options: DomainOptions<
    { namespace: string; scheduleId: string },
    OperationOutput<typeof scheduleOperations.describe>
  >,
) {
  return createReadResource({
    ...options,
    operationId: scheduleOperations.describe.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(scheduleOperations.describe, details, { signal }),
  });
}

export function createBatchResource(
  options: DomainOptions<
    { namespace: string; jobId: string },
    OperationOutput<typeof batchOperations.describe>
  >,
) {
  return createReadResource({
    ...options,
    operationId: batchOperations.describe.descriptor.id,
    readInput: () => ({
      transport: options.transport(),
      details: options.readTarget(),
    }),
    key: keyed,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(batchOperations.describe, details, { signal }),
  });
}

type SectionState<Data> =
  | { state: 'not-requested' }
  | { state: 'loading'; previous?: ResourceResult<Data> }
  | { state: 'ready'; result: ResourceResult<Data> }
  | {
      state: 'unsupported' | 'forbidden' | 'disabled' | 'unknown';
      error: OperationError;
    }
  | {
      state: 'error';
      error: OperationError;
      previous?: ResourceResult<Data>;
    };

type QueueSectionData =
  | TaskQueueSection
  | ({ section: 'partitions' } & OperationOutput<
      typeof workerOperations.partitions
    >)
  | {
      section: 'workers';
      entries: OperationOutput<typeof workerOperations.list>['entries'];
      incomplete: boolean;
    };
type QueueSection = QueueSectionData['section'];

/** Observe queue sections independently so one denied read leaves other observations intact. */
export function createTaskQueueResource(options: {
  transport: TransportGetter;
  readQueue: () => TaskQueueReference;
  sections?: readonly QueueSection[];
}) {
  const names: readonly QueueSection[] = [
    'pollers',
    'statistics',
    'configuration',
    'routing',
    'partitions',
    'workers',
  ];
  const wanted = options.sections ?? [
    'pollers',
    'statistics',
    'configuration',
    'routing',
  ];
  const sections = new Map(
    names.map(
      (section) =>
        [
          section,
          createReadResource({
            operationId:
              section === 'partitions'
                ? workerOperations.partitions.descriptor.id
                : section === 'workers'
                  ? workerOperations.list.descriptor.id
                  : workerOperations.queueSection.descriptor.id,
            readInput: () => ({
              transport: options.transport(),
              details: options.readQueue(),
            }),
            key: (input) => JSON.stringify([keyed(input), section]),
            scopeKey: ({ transport, details }) =>
              scopedKey(transport, details.namespace),
            async read(
              { transport, details: queue },
              signal,
            ): Promise<QueueSectionData> {
              if (section === 'partitions')
                return {
                  section,
                  ...(await transport.execute(
                    workerOperations.partitions,
                    { queue },
                    { signal },
                  )),
                };
              if (section === 'workers') {
                const result = await transport.execute(
                  workerOperations.list,
                  { namespace: queue.namespace, pageSize: 100 },
                  { signal },
                );
                return {
                  section,
                  entries: result.entries.filter(
                    (worker) => worker.taskQueue === queue.taskQueue,
                  ),
                  incomplete: !!result.cursor,
                };
              }
              return readTaskQueueSection(transport, queue, section, {
                signal,
              });
            },
          }),
        ] as const,
    ),
  );
  return {
    get queue() {
      return options.readQueue();
    },
    section<Section extends QueueSection>(
      section: Section,
    ): SectionState<Extract<QueueSectionData, { section: Section }>> {
      const resource = sections.get(section)!;
      const observed = resource.result;
      const result =
        observed?.data.section === section
          ? {
              ...observed,
              data: observed.data as Extract<
                QueueSectionData,
                { section: Section }
              >,
            }
          : undefined;
      const error = resource.initialError ?? resource.refreshError;
      if (resource.isInitialLoading || resource.isRefreshing)
        return { state: 'loading', previous: result };
      if (error) {
        const states = {
          UNSUPPORTED: 'unsupported',
          FORBIDDEN: 'forbidden',
          DISABLED: 'disabled',
          CAPABILITY_UNKNOWN: 'unknown',
        } as const;
        const state = states[error.code as keyof typeof states];
        return state
          ? { state, error }
          : { state: 'error', error, previous: result };
      }
      return result ? { state: 'ready', result } : { state: 'not-requested' };
    },
    refresh(section: QueueSection) {
      return sections.get(section)!.refresh();
    },
    activate() {
      const release = wanted.map((section) =>
        sections.get(section)!.activate(),
      );
      return () => {
        for (const stop of release) stop();
      };
    },
    dispose() {
      for (const resource of sections.values()) resource.dispose();
    },
  };
}

type ExactDescription = OperationOutput<typeof workflowOperations.describe>;

/** Read an exact run or explicitly follow the latest chain, capturing a run for commands. */
export function createWorkflowExecutionResource(
  options: DomainOptions<WorkflowSelector, ExactDescription>,
) {
  const source = () => ({
    transport: options.transport(),
    details: options.readTarget(),
  });
  const key = ({ transport, details }: Target<WorkflowSelector>) =>
    JSON.stringify([
      scopedKey(transport, details.namespace),
      referenceKey(details),
    ]);
  const resource = createReadResource({
    ...options,
    operationId: workflowOperations.describe.descriptor.id,
    readInput: source,
    key,
    scopeKey: ({ transport, details }) =>
      scopedKey(transport, details.namespace),
    read: ({ details, transport }, signal) =>
      transport.execute(
        workflowOperations.describe,
        { selector: details },
        { signal },
      ),
  });
  const commands = createCommandTracker({
    scopeKey: () => {
      const { details, transport } = source();
      return scopedKey(transport, details.namespace);
    },
    invalidate: (_, target) => {
      if (
        resource.result &&
        referenceKey(resource.result.data.execution) === referenceKey(target)
      )
        resource.invalidate();
    },
  });
  const target = () => {
    const current = untrack(source);
    const snapshot = resource.result;
    const execution =
      current.details.kind === 'workflow-execution'
        ? current.details
        : snapshot?.key === key(current)
          ? snapshot.data.execution
          : undefined;
    if (!execution)
      throw new TemporalOperationError({
        code: 'INVALID_INPUT',
        message:
          'Read the current Workflow run before issuing a command to its chain.',
        operationId: 'workflow.describe',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
    return { execution, transport: current.transport };
  };
  return {
    read: resource,
    commands,
    requestCancellation(requestId: string, reason?: string) {
      const { execution, transport } = target();
      const operation = workflowOperations.requestCancellation;
      return commands.run(
        operation.descriptor,
        execution,
        () => transport.execute(operation, { execution, requestId, reason }),
        { requestId },
      );
    },
    terminate(reason: string) {
      const { execution, transport } = target();
      const operation = workflowOperations.terminate;
      return commands.run(operation.descriptor, execution, () =>
        transport.execute(operation, { execution, reason }),
      );
    },
    async sendSignal(
      name: string,
      requestId: string,
      arguments_: MessageInput,
    ) {
      const { execution, transport } = target();
      const operation = workflowOperations.signal;
      return commands.run(
        operation.descriptor,
        execution,
        () =>
          transport.execute(operation, {
            execution,
            requestId,
            name,
            arguments: arguments_,
          }),
        { requestId },
      );
    },
    dispose() {
      resource.dispose();
      commands.dispose();
    },
  };
}

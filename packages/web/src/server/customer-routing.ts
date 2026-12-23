import type { WorkerConnectionReference } from '@lostgradient/backchannel/worker-contracts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { OperationInput, RequestOptions } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import type { OperationError } from '../protocol.js';
import {
  identifierSchema,
  namespaceSchema,
  runIdSchema,
} from '../references.js';
import { wireValueSchema } from '../wire.js';
import type { WirePayload, WireValue } from '../wire.js';
import { workflowOperations } from '../workflow.js';
import type { RequestContext } from './authorization.js';
import type { OperationExecutor } from './execute.js';

/**
 * One approved operation, registered by the trusted host. Choosing its queues
 * grants no access. Durations are milliseconds.
 */
export type CustomerOperationRegistration = Readonly<{
  operation: string;
  /** Raise it when anything else here changes. */
  version: number;
  /** Every version of one operation uses the same Namespace. */
  namespace: string;
  workflowType: string;
  activityName: string;
  workflowTaskQueue: string;
  activityTaskQueue: string;
  /** How long the Activity may wait for a Worker before it is `unavailable`. */
  scheduleToStartTimeout: number;
  scheduleToCloseTimeout: number;
  executionTimeout: number;
}>;

/**
 * What the host approved this operation under. It takes part in the conflict
 * check and never enters Workflow input. A Worker session is deliberately not
 * part of it, so a restart does not turn a repeat into a conflict.
 */
export type CustomerOperationBinding = Readonly<{
  principal: string;
  scope: string;
  /** The Worker, or the group of Workers, that is eligible. */
  installationId: string;
  /** The provider account and connection, by reference. */
  providerConnection: Readonly<{
    reference: WorkerConnectionReference;
    revision: number;
  }>;
  billingIntent?: string;
  /** The generation of the grant, opaque to the router. */
  grantRevision: string;
}>;

export type CustomerOperationRequest = Readonly<{
  operation: string;
  version: number;
  namespace: string;
  /** A UUID the host chooses once for the operation and repeats on every retry. */
  key: string;
  /** The business arguments, as JSON values. */
  arguments: readonly WireValue[];
}>;

/** The one argument of a registered Workflow, built from its registration. */
export type CustomerOperationWorkflowInput = Readonly<
  Pick<
    CustomerOperationRegistration,
    | 'activityName'
    | 'activityTaskQueue'
    | 'scheduleToStartTimeout'
    | 'scheduleToCloseTimeout'
  > & { arguments: readonly WireValue[] }
>;

/** Names one exact Run. It holds no argument and no binding. */
export type CustomerOperationReceipt = Readonly<{
  operation: string;
  version: number;
  namespace: string;
  workflowId: string;
  runId: string;
  requestId: string;
}>;

export type CustomerOperationStart =
  | Readonly<{ status: 'started'; receipt: CustomerOperationReceipt }>
  /** The Run under this key was started for different input. */
  | Readonly<{ status: 'conflict' }>
  /** Nothing can say which Run is this request's. A repeat is safe, not sure to settle. */
  | Readonly<{ status: 'unresolved' }>;

export type CustomerOperationResult =
  | Readonly<{ status: 'completed'; result: WirePayload[] }>
  /**
   * No Worker claimed the pending attempt in time. Final: none can run it later.
   * An earlier attempt may have run, so this does not prove nothing was sent.
   */
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'failed' | 'canceled' | 'terminated' | 'timed-out' }>
  /** The wait ended first. Wait again. */
  | Readonly<{ status: 'pending' }>
  /** The Run was continued or can no longer be found. */
  | Readonly<{ status: 'unresolved' }>;

export type CustomerOperationCancellation = Readonly<{
  /** `requested` acknowledges the request. A closed Run ignores it. */
  status: 'requested' | 'unresolved';
}>;

export type CustomerOperationRouter = Readonly<{
  /**
   * The Workflow ID `start` will use, sending nothing. The Activity can run
   * before `start` returns, so first record the version, binding and arguments
   * under it, and call `start` only if the record holds exactly those.
   */
  workflowId(
    request: CustomerOperationRequest,
    binding: CustomerOperationBinding,
  ): string;
  start(
    request: CustomerOperationRequest,
    binding: CustomerOperationBinding,
    context: RequestContext,
    call?: RequestOptions,
  ): Promise<CustomerOperationStart>;
  wait(
    receipt: CustomerOperationReceipt,
    context: RequestContext,
    call?: RequestOptions,
  ): Promise<CustomerOperationResult>;
  cancel(
    receipt: CustomerOperationReceipt,
    context: RequestContext,
    call?: RequestOptions,
  ): Promise<CustomerOperationCancellation>;
}>;

const positive = z.number().int().positive();
const operation = {
  operation: identifierSchema,
  version: positive,
  namespace: namespaceSchema,
};
const registrationSchema = z.strictObject({
  ...operation,
  workflowType: identifierSchema,
  activityName: identifierSchema,
  workflowTaskQueue: identifierSchema,
  activityTaskQueue: identifierSchema,
  scheduleToStartTimeout: positive,
  scheduleToCloseTimeout: positive,
  executionTimeout: positive,
});
const requestSchema = z.strictObject({
  ...operation,
  key: z.uuid().transform((key) => key.toLowerCase()),
  arguments: z.array(wireValueSchema).max(128),
});
const bindingSchema = z.strictObject({
  principal: identifierSchema,
  scope: identifierSchema,
  installationId: identifierSchema,
  providerConnection: z.strictObject({
    reference: z.strictObject({
      scope: identifierSchema,
      id: identifierSchema,
    }),
    revision: z.number().int().nonnegative(),
  }),
  billingIntent: identifierSchema.optional(),
  grantRevision: identifierSchema,
});
const receiptSchema = z.strictObject({
  ...operation,
  workflowId: identifierSchema,
  runId: runIdSchema,
  requestId: identifierSchema,
});

/** The fields this module reads from Describe, on a start it has to settle. */
const startedBy = z.object({
  execution: z.object({ runId: z.string() }),
  observation: z.object({
    workflowExecutionInfo: z.object({ firstRunId: z.string() }),
    workflowExtendedInfo: z.object({
      requestIdInfos: z.record(z.string(), z.unknown()),
    }),
  }),
});
const startedEvent = z.object({
  eventType: z.literal(1),
  eventId: z.literal('1'),
});
const scheduleToStart = 2;
const unclaimed = z.object({
  info: z.object({
    type: z.literal('activity'),
    attributes: z.object({ activityType: z.object({ name: z.string() }) }),
  }),
  cause: z.object({
    info: z.object({
      type: z.literal('timeout'),
      attributes: z.object({ timeoutType: z.literal(scheduleToStart) }),
    }),
  }),
});

/** JSON with sorted keys, so that only a change of value changes a digest. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
    .join(',')}}`;
}

/** Marks a start as this router's, whatever input it was for. */
const requestIdPrefix = 'customer-operation-request-';

const digest = (...parts: unknown[]) =>
  createHash('sha256').update(canonical(parts)).digest('hex');

const duration = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: (milliseconds % 1000) * 1_000_000,
});

const name = (operationName: string, version: number) =>
  JSON.stringify([operationName, version]);

/** Fixed text only: nothing a caller supplied reaches an error. */
const refuse = (operationId: string, message: string) =>
  new TemporalOperationError({
    code: 'INVALID_INPUT',
    operationId,
    message,
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });

function register(registrations: readonly CustomerOperationRegistration[]) {
  const registered = new Map<string, CustomerOperationRegistration>();
  const namespaces = new Map<string, string>();
  for (const candidate of registrations) {
    const parsed = registrationSchema.safeParse(candidate);
    if (!parsed.success)
      throw new Error('Invalid customer operation registration');
    const registration = parsed.data;
    if (
      registration.scheduleToStartTimeout >=
        registration.scheduleToCloseTimeout ||
      registration.scheduleToCloseTimeout >= registration.executionTimeout
    )
      throw new Error(
        'A registration needs scheduleToStartTimeout < scheduleToCloseTimeout < executionTimeout',
      );
    const key = name(registration.operation, registration.version);
    if (registered.has(key))
      throw new Error('Duplicate customer operation registration');
    const namespace = namespaces.get(registration.operation);
    if (namespace !== undefined && namespace !== registration.namespace)
      throw new Error('Every version of an operation uses one Namespace');
    namespaces.set(registration.operation, registration.namespace);
    registered.set(key, registration);
  }
  return registered;
}

/**
 * Route registered operations to their Task Queues through an installed
 * `workflow.start`, `workflow.describe`, `workflow.result` and
 * `workflow.request-cancellation`. It stores nothing: the key names the
 * Workflow ID, and what the key was first used with names the request ID, so
 * repeats are recognised for as long as Temporal retains the Workflow.
 */
export function createCustomerOperationRouter(options: {
  registrations: readonly CustomerOperationRegistration[];
  executor: OperationExecutor;
}): CustomerOperationRouter {
  const { executor } = options;
  const registered = register(options.registrations);

  function registrationFor(
    operationId: string,
    target: { operation: string; version: number; namespace: string },
  ) {
    const registration = registered.get(name(target.operation, target.version));
    if (registration?.namespace !== target.namespace)
      throw refuse(operationId, 'The operation is not registered.');
    return registration;
  }

  async function execute<Data>(
    operationId: string,
    input: unknown,
    context: RequestContext,
    call: RequestOptions | undefined,
  ): Promise<{ ok: true; data: Data } | { ok: false; error: OperationError }> {
    const envelope = await executor.execute(
      operationId,
      input,
      context.scope,
      context,
      call,
    );
    return envelope.ok ? { ok: true, data: envelope.data as Data } : envelope;
  }

  /** Read a receipt and name its exact Run, before anything is sent. */
  function exact(
    operationId: string,
    candidate: CustomerOperationReceipt,
    context: RequestContext,
  ) {
    const parsed = receiptSchema.safeParse(candidate);
    if (!parsed.success) throw refuse(operationId, 'Invalid receipt.');
    const { namespace, workflowId, runId, requestId } = parsed.data;
    return {
      registration: registrationFor(operationId, parsed.data),
      requestId,
      execution: {
        kind: 'workflow-execution' as const,
        connectionId: context.scope.connectionId,
        namespace,
        workflowId,
        runId,
      },
    };
  }

  /** Copy and check what a caller handed over, and name its Workflow. */
  function admit(
    operationId: string,
    candidate: CustomerOperationRequest,
    approved: CustomerOperationBinding,
  ) {
    const request = requestSchema.safeParse(candidate);
    const binding = bindingSchema.safeParse(approved);
    if (!request.success || !binding.success)
      throw refuse(operationId, 'Invalid operation request.');
    const registration = registrationFor(operationId, request.data);
    const workflowId = `customer-operation-${digest(registration.operation, binding.data.scope, request.data.key)}`;
    return {
      registration,
      workflowId,
      request: request.data,
      binding: binding.data,
    };
  }

  return {
    workflowId: (candidate, approved) =>
      admit(workflowOperations.start.descriptor.id, candidate, approved)
        .workflowId,

    async start(candidate, approved, context, call) {
      const operationId = workflowOperations.start.descriptor.id;
      // Both are copied here, before the first await can let them change.
      const { registration, workflowId, request, binding } = admit(
        operationId,
        candidate,
        approved,
      );
      const { operation, version, namespace } = registration;
      const requestId =
        requestIdPrefix +
        digest(workflowId, version, binding, request.arguments);
      const started = (runId: string): CustomerOperationStart => ({
        status: 'started',
        receipt: {
          operation,
          version,
          namespace,
          workflowId,
          runId,
          requestId,
        },
      });
      const input = {
        activityName: registration.activityName,
        activityTaskQueue: registration.activityTaskQueue,
        scheduleToStartTimeout: registration.scheduleToStartTimeout,
        scheduleToCloseTimeout: registration.scheduleToCloseTimeout,
        arguments: request.arguments,
      } satisfies CustomerOperationWorkflowInput;
      const result = await execute<{
        execution: { runId: string };
        firstExecutionRunId?: string;
      }>(
        operationId,
        {
          namespace,
          workflowId,
          workflowType: registration.workflowType,
          taskQueue: registration.workflowTaskQueue,
          requestId,
          executionTimeout: duration(registration.executionTimeout),
          arguments: { encoding: 'application', values: [input] },
          conflictPolicy: 'fail',
          reusePolicy: 'reject-duplicate',
        } satisfies OperationInput<typeof workflowOperations.start>,
        context,
        call,
      );
      if (result.ok) {
        const { execution, firstExecutionRunId } = result.data;
        return firstExecutionRunId && firstExecutionRunId !== execution.runId
          ? { status: 'unresolved' }
          : started(execution.runId);
      }
      // Only these two leave a Workflow that may already be this request's.
      const { code, grpcCode } = result.error;
      if (
        code !== 'UNKNOWN_OUTCOME' &&
        !(code === 'CONFLICT' && grpcCode === 6)
      )
        throw new TemporalOperationError(result.error);
      const described = await execute(
        workflowOperations.describe.descriptor.id,
        {
          selector: {
            kind: 'workflow-chain',
            connectionId: context.scope.connectionId,
            namespace,
            workflowId,
          },
        },
        context,
        call,
      );
      if (!described.ok) return { status: 'unresolved' };
      const found = startedBy.safeParse(described.data);
      if (!found.success) return { status: 'unresolved' };
      const { execution, observation } = found.data;
      if (observation.workflowExecutionInfo.firstRunId !== execution.runId)
        return { status: 'unresolved' };
      const { requestIdInfos } = observation.workflowExtendedInfo;
      if (startedEvent.safeParse(requestIdInfos[requestId]).success)
        return started(execution.runId);
      // The router never starts a second Run under one Workflow ID, so a Run it
      // started for other input is the key's first use. Anything else started
      // this one, perhaps after this request's Run, and settles nothing.
      return Object.entries(requestIdInfos).some(
        ([id, info]) =>
          id.startsWith(requestIdPrefix) &&
          startedEvent.safeParse(info).success,
      )
        ? { status: 'conflict' }
        : { status: 'unresolved' };
    },

    async wait(receipt, context, call) {
      const operationId = workflowOperations.result.descriptor.id;
      const { registration, execution } = exact(operationId, receipt, context);
      const result = await execute<{
        status:
          | 'completed'
          | 'failed'
          | 'canceled'
          | 'terminated'
          | 'timed-out'
          | 'continued-as-new';
        result?: WirePayload[];
        failure?: unknown;
        nextExecution?: unknown;
      }>(operationId, { execution, followRuns: false }, context, call);
      if (!result.ok) {
        const { code } = result.error;
        if (code === 'DEADLINE_EXCEEDED' || code === 'CANCELED')
          return { status: 'pending' };
        if (code === 'NOT_FOUND') return { status: 'unresolved' };
        throw new TemporalOperationError(result.error);
      }
      const { status, nextExecution, failure } = result.data;
      if (status === 'continued-as-new' || nextExecution)
        return { status: 'unresolved' };
      if (status === 'completed')
        return { status, result: result.data.result ?? [] };
      const activity =
        status === 'failed' ? unclaimed.safeParse(failure).data : undefined;
      return activity?.info.attributes.activityType.name ===
        registration.activityName
        ? { status: 'unavailable' }
        : { status };
    },

    async cancel(receipt, context, call) {
      const operationId = workflowOperations.requestCancellation.descriptor.id;
      const { execution, requestId } = exact(operationId, receipt, context);
      const result = await execute(
        operationId,
        { execution, requestId: `${requestId}:cancel` },
        context,
        call,
      );
      if (result.ok) return { status: 'requested' };
      const { code } = result.error;
      if (code === 'UNKNOWN_OUTCOME' || code === 'NOT_FOUND')
        return { status: 'unresolved' };
      throw new TemporalOperationError(result.error);
    },
  };
}

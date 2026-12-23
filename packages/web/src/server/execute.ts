import type { z } from 'zod';
import { inspectOperationAccess } from './authorization.js';
import {
  canceled,
  protocolVersion,
  TemporalOperationError,
} from '../protocol.js';
import type { OperationEnvelope, OperationError } from '../protocol.js';
import type { OperationCapability } from '../discovery.js';
import type {
  Operation,
  OperationDescriptor,
  RequestOptions,
} from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import type { WireRecord } from '../wire.js';
import type {
  Access,
  AuthorizationCheck,
  RequestContext,
} from './authorization.js';

export type CallContext = {
  request: RequestContext;
  signal: AbortSignal;
  deadline: number;
  markDispatched(): void;
  checkAuthorization(
    operation: OperationDescriptor,
    resource: ResourceReference,
    input: unknown,
  ): Promise<void>;
};

export type OperationAudit = {
  phase: 'start' | 'finish' | 'indeterminate';
  operationId: string;
  principal: string;
  resource: ResourceReference;
  correlation?: WireRecord;
  status?: OperationError['code'] | 'success';
};

export type HandlerOptions = {
  timeoutMs?: number;
  /** Operation IDs that may only dispatch through a verified review plan. */
  planOnly?: readonly string[];
  audit?: (event: OperationAudit) => void;
  unexpected?: (details: { operationId: string; name: string }) => void;
  /** Observe the dispatch boundary of the currently invoked operation. */
  onDispatch?: () => void;
};

/** The deadline an installed operation runs under: the caller's, capped by the host's. */
export function operationTimeout(
  options: RequestOptions = {},
  hooks: HandlerOptions = {},
) {
  return Math.min(hooks.timeoutMs ?? 30_000, options.timeoutMs ?? 60_000);
}

export type InstalledOperation = {
  descriptor: OperationDescriptor;
  input: z.ZodType;
  output: z.ZodType;
  /** Inspect a proposed call through the same input schema and resource policy used for dispatch. */
  inspect?(
    input: unknown,
    namespace: string,
    request: RequestContext,
    signal: AbortSignal,
  ): Promise<Pick<OperationCapability, 'authorization' | 'capability'>>;
  invoke(
    input: unknown,
    request: RequestContext,
    options?: RequestOptions,
    hooks?: HandlerOptions,
  ): Promise<OperationEnvelope<unknown>>;
};

function accessError(
  access: Exclude<Access, 'allowed'>,
  operationId: string,
  resource: ResourceReference,
) {
  return new TemporalOperationError({
    code: access === 'forbidden' ? 'FORBIDDEN' : 'UNAUTHENTICATED',
    operationId,
    resource,
    message:
      access === 'forbidden'
        ? 'Access to this operation was denied.'
        : 'The authorization session expired.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });
}

/**
 * A `DOMException` and an abort reason may carry a numeric `code` of their own,
 * which is not a gRPC status.
 */
function readGrpcCode(error: unknown, signal: AbortSignal) {
  if (error instanceof DOMException) return;
  if (signal.aborted && error === signal.reason) return;
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'number'
  )
    return error.code;
}

const grpcCodes = new Map<number, [OperationError['code'], string]>([
  [1, ['CANCELED', 'The operation was canceled.']],
  [3, ['INVALID_INPUT', 'Temporal rejected the operation parameters.']],
  [4, ['DEADLINE_EXCEEDED', 'The Temporal operation deadline elapsed.']],
  [5, ['NOT_FOUND', 'The Temporal resource was not found.']],
  [6, ['CONFLICT', 'The Temporal resource already exists.']],
  [7, ['FORBIDDEN', 'The Temporal service denied access.']],
  [8, ['UNAVAILABLE', 'The Temporal service is temporarily rate limited.']],
  [9, ['CONFLICT', 'A Temporal operation precondition failed.']],
  [10, ['CONFLICT', 'The Temporal service aborted a concurrent operation.']],
  [
    12,
    ['UNSUPPORTED', 'The Temporal service does not implement this operation.'],
  ],
  [14, ['UNAVAILABLE', 'The Temporal service is unavailable.']],
  [16, ['UNAUTHENTICATED', 'Temporal service authentication failed.']],
]);

export function installOperation<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(
  operation: Operation<Input, Output>,
  handler: (
    input: z.output<Input>,
    context: CallContext,
  ) => Promise<z.input<Output>>,
): InstalledOperation {
  const { descriptor } = operation;
  const operationId = descriptor.id;
  return {
    descriptor,
    input: operation.input,
    output: operation.output,
    inspect: (input, namespace, request, signal) =>
      inspectOperationAccess(operation, input, namespace, request, signal),
    async invoke(input, request, options = {}, hooks = {}) {
      const failure = (error: OperationError): OperationEnvelope<never> => ({
        version: protocolVersion,
        ok: false,
        error,
      });
      const parsed = operation.input.safeParse(input);
      if (!parsed.success) {
        return failure({
          code: 'INVALID_INPUT',
          operationId,
          message: 'Invalid operation parameters.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      }
      const resource = operation.reference(parsed.data, request.scope);
      const correlation = operation.correlation?.(parsed.data);
      const audit = (
        phase: OperationAudit['phase'],
        status?: OperationAudit['status'],
      ) => {
        try {
          hooks.audit?.({
            phase,
            operationId,
            principal: request.principal,
            resource,
            correlation,
            status,
          });
        } catch {
          hooks.unexpected?.({ operationId, name: 'AuditHookError' });
        }
      };
      const command = descriptor.behavior === 'command';
      let dispatched = false;
      let answered = false;
      let authFailure: TemporalOperationError | undefined;
      const authController = new AbortController();
      const timeoutMs = operationTimeout(options, hooks);
      const deadline = Date.now() + timeoutMs;
      const timeout = AbortSignal.timeout(timeoutMs);
      const signals = [timeout, authController.signal];
      if (request.revocation) signals.push(request.revocation);
      if (options.signal) signals.push(options.signal);
      const signal = AbortSignal.any(signals);

      const authorize = async (check: AuthorizationCheck) => {
        if (
          request.revocation?.aborted ||
          (request.expiresAt !== undefined && request.expiresAt <= Date.now())
        ) {
          throw accessError('unauthenticated', operationId, check.resource);
        }
        signal.throwIfAborted();
        const access = await request.authorize(check);
        if (access !== 'allowed')
          throw accessError(access, operationId, check.resource);
        signal.throwIfAborted();
      };
      const check = {
        operation: descriptor,
        resource,
        input: parsed.data,
        signal,
      };
      let expiryTimer: ReturnType<typeof setTimeout> | undefined;
      let revalidateTimer: ReturnType<typeof setTimeout> | undefined;
      const expire = () => {
        authFailure = accessError('unauthenticated', operationId, resource);
        authController.abort(authFailure);
      };
      const scheduleRevalidation = (interval: number) => {
        revalidateTimer = setTimeout(async () => {
          try {
            await authorize(check);
            if (!signal.aborted) scheduleRevalidation(interval);
          } catch (error) {
            authFailure =
              error instanceof TemporalOperationError
                ? error
                : accessError('unauthenticated', operationId, resource);
            authController.abort(authFailure);
          }
        }, interval);
      };

      try {
        if (resource.connectionId !== request.scope.connectionId)
          throw accessError('forbidden', operationId, resource);
        await authorize(check);
        const capability = await request.capability?.(descriptor.capability);
        if (capability && capability.state !== 'supported') {
          const codes = {
            disabled: 'DISABLED',
            unsupported: 'UNSUPPORTED',
            forbidden: 'FORBIDDEN',
            unknown: 'CAPABILITY_UNKNOWN',
          } as const;
          return failure({
            code: codes[capability.state],
            operationId,
            resource,
            message: 'The capability is unavailable in this security context.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          });
        }
        if (request.expiresAt !== undefined) {
          expiryTimer = setTimeout(
            expire,
            Math.max(
              0,
              Math.min(request.expiresAt - Date.now(), 2_147_483_647),
            ),
          );
        }
        if (descriptor.behavior === 'observation') {
          scheduleRevalidation(
            Math.max(10, Math.min(request.revalidateEveryMs ?? 5_000, 30_000)),
          );
        }
        signal.throwIfAborted();
        audit('start');
        const value = await handler(parsed.data, {
          request,
          deadline,
          signal,
          markDispatched() {
            signal.throwIfAborted();
            dispatched = true;
            hooks.onDispatch?.();
          },
          checkAuthorization: (operation, resource, input) =>
            authorize({ operation, resource, input, signal }),
        });
        answered = true;
        await authorize(check);
        const output = operation.output.safeParse(value);
        if (!output.success) throw new Error('Operation returned invalid data');
        audit('finish', 'success');
        return { version: protocolVersion, ok: true, data: output.data };
      } catch (cause) {
        const grpcCode = readGrpcCode(cause, signal);
        const grpc =
          grpcCode === undefined ? undefined : grpcCodes.get(grpcCode);
        const unavailable =
          grpcCode === undefined || [1, 2, 4, 13, 14].includes(grpcCode);
        // Once the handler has its answer, the service took the command: no
        // later refusal or abort can say that it was rejected or never sent.
        if (
          command &&
          dispatched &&
          (answered ||
            (unavailable &&
              (!(cause instanceof TemporalOperationError) ||
                (signal.aborted && cause.detail.outcome === 'not-dispatched'))))
        ) {
          audit('indeterminate', 'UNKNOWN_OUTCOME');
          return failure({
            code: 'UNKNOWN_OUTCOME',
            operationId,
            resource,
            correlation,
            grpcCode,
            message: 'The Temporal operation outcome could not be confirmed.',
            retry: 'reconcile-first',
            outcome: 'unknown',
          });
        }
        const access =
          authFailure ??
          (request.revocation?.aborted
            ? accessError('unauthenticated', operationId, resource)
            : undefined);
        const explicit =
          access ??
          (cause instanceof TemporalOperationError ? cause : undefined);
        if (explicit) {
          audit('finish', explicit.detail.code);
          return failure({
            ...explicit.detail,
            operationId,
            resource,
            correlation: correlation ?? explicit.detail.correlation,
          });
        }
        if (options.signal?.aborted)
          return failure({ ...canceled(operationId).detail, resource });
        const deadlineElapsed =
          timeout.aborted || (grpcCode === 1 && Date.now() >= deadline);
        const status = deadlineElapsed
          ? (['DEADLINE_EXCEEDED', 'The operation deadline elapsed.'] as const)
          : grpc;
        if (status) {
          audit('finish', status[0]);
          return failure({
            code: status[0],
            message: status[1],
            operationId,
            resource,
            correlation,
            grpcCode,
            retry:
              !command &&
              ['UNAVAILABLE', 'DEADLINE_EXCEEDED'].includes(status[0])
                ? 'safe-to-retry'
                : 'do-not-retry',
            outcome: dispatched ? 'rejected' : 'not-dispatched',
          });
        }
        hooks.unexpected?.({
          operationId,
          name: cause instanceof Error ? cause.name : 'Error',
        });
        audit('finish', 'INTERNAL');
        return failure({
          code: 'INTERNAL',
          operationId,
          resource,
          message: 'The operation could not be completed.',
          retry: 'unknown',
          outcome: 'not-dispatched',
        });
      } finally {
        authController.abort();
        clearTimeout(expiryTimer);
        clearTimeout(revalidateTimer);
      }
    },
  };
}

export type OperationExecutor = {
  descriptor(id: string): OperationDescriptor | undefined;
  execute(
    id: string,
    input: unknown,
    claimedScope: ConnectionContext,
    request: RequestContext,
    call?: RequestOptions,
  ): Promise<OperationEnvelope<unknown>>;
};

type ReviewedExecutor = OperationExecutor['execute'];

export function createOperationExecutorWithReviewedDispatch(
  operations: readonly InstalledOperation[],
  options: HandlerOptions = {},
): { executor: OperationExecutor; executeReviewed: ReviewedExecutor } {
  const allowed = new Map(
    operations.map((operation) => [operation.descriptor.id, operation]),
  );
  if (allowed.size !== operations.length)
    throw new Error('Duplicate operation ID in the installed registry');
  const planOnly = new Set(options.planOnly ?? []);
  for (const operationId of planOnly) {
    const operation = allowed.get(operationId);
    if (!operation)
      throw new Error(`Unknown plan-only operation ID: ${operationId}`);
    if (operation.descriptor.behavior !== 'command')
      throw new Error(`Plan-only operation must be a command: ${operationId}`);
  }

  async function execute(
    id: string,
    input: unknown,
    claimedScope: ConnectionContext,
    request: RequestContext,
    call?: RequestOptions,
    reviewed = false,
  ): Promise<OperationEnvelope<unknown>> {
    if (
      claimedScope.connectionId !== request.scope.connectionId ||
      claimedScope.authorizationKey !== request.scope.authorizationKey
    ) {
      return {
        version: protocolVersion,
        ok: false,
        error: {
          ...accessError('unauthenticated', id, {
            kind: 'connection',
            connectionId: request.scope.connectionId,
          }).detail,
          resource: undefined,
        },
      };
    }
    const operation = allowed.get(id);
    if (!operation)
      return {
        version: protocolVersion,
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          operationId: id,
          message: 'Unknown operation.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      };
    if (planOnly.has(id) && !reviewed)
      return {
        version: protocolVersion,
        ok: false,
        error: {
          code: 'FORBIDDEN',
          operationId: id,
          message: 'This host requires a verified operation plan.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      };
    return operation.invoke(input, request, call, options);
  }

  return {
    executor: {
      descriptor(id: string) {
        return allowed.get(id)?.descriptor;
      },
      execute(
        id: string,
        input: unknown,
        claimedScope: ConnectionContext,
        request: RequestContext,
        call?: RequestOptions,
      ): Promise<OperationEnvelope<unknown>> {
        return execute(id, input, claimedScope, request, call);
      },
    },
    executeReviewed(
      id: string,
      input: unknown,
      claimedScope: ConnectionContext,
      request: RequestContext,
      call?: RequestOptions,
    ) {
      return execute(id, input, claimedScope, request, call, true);
    },
  };
}

export function createOperationExecutor(
  operations: readonly InstalledOperation[],
  options: HandlerOptions = {},
) {
  return createOperationExecutorWithReviewedDispatch(operations, options)
    .executor;
}

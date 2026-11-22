import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  inspectWriteReceiptOperation,
  recoveryReceiptSchema,
  type RecoveryReceipt,
} from './operation-recovery.js';
import {
  checkDirectory,
  digest,
  hasCode,
  persist,
  readReceipt,
  type OperatorEnvelope,
} from './operator-receipts.js';
import {
  installOperation,
  operationTimeout,
  type InstalledOperation,
} from './server/execute.js';
import {
  protocolVersion,
  TemporalOperationError,
  type OperationEnvelope,
} from './protocol.js';
import { batchOperations } from './operations/administration.js';
import { workflowOperations } from './workflow.js';

export const durableWriteReceiptSchema = z.strictObject({
  version: z.literal(1),
  operation: z.enum(['workflow.update', 'batch.start', 'batch.stop']),
  operationId: z.string().regex(/^[0-9a-f]{64}$/),
  endpoint: z.string(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  recovery: recoveryReceiptSchema,
  state: z.enum(['prepared', 'accepted']),
  principal: z.string(),
  connectionId: z.string(),
  observedAt: z.number().int().nonnegative(),
});
export type DurableWriteReceipt = z.infer<typeof durableWriteReceiptSchema>;

type DurableWriteOptions = {
  operation: DurableWriteReceipt['operation'];
  input: unknown;
  endpoint: string;
  principal: string;
  connectionId: string;
  directory: string;
  recovery: RecoveryReceipt;
  hasDispatched?(): boolean;
  invoke(): Promise<OperationEnvelope<unknown>>;
};

function writeOperationId(
  operation: DurableWriteReceipt['operation'],
  endpoint: string,
  recovery: RecoveryReceipt,
  principal: string,
  connectionId: string,
) {
  return digest(
    'operation-receipt',
    operation,
    endpoint,
    principal,
    connectionId,
    recovery,
  );
}

function recoveryFailure(
  operation: string,
  recovery: RecoveryReceipt,
  message: string,
): OperatorEnvelope {
  return {
    version: protocolVersion,
    ok: false,
    error: {
      operationId: operation,
      code: 'UNKNOWN_OUTCOME',
      message,
      outcome: 'unknown',
      retry: 'reconcile-first',
      details: { recoveryReceipt: recovery },
    },
  };
}

/** Persist non-Start write identity before dispatch and refuse replay after restart. */
export async function runWithDurableWriteReceipt(
  options: DurableWriteOptions,
): Promise<OperatorEnvelope> {
  const operationId = writeOperationId(
    options.operation,
    options.endpoint,
    options.recovery,
    options.principal,
    options.connectionId,
  );
  const path = join(options.directory, `${operationId}.write.json`);
  const acceptedPath = join(
    options.directory,
    `${operationId}.write.accepted.json`,
  );
  const fingerprint = digest(options.input);
  const prepared: DurableWriteReceipt = {
    version: 1,
    operation: options.operation,
    operationId,
    endpoint: options.endpoint,
    fingerprint,
    recovery: options.recovery,
    state: 'prepared',
    principal: options.principal,
    connectionId: options.connectionId,
    observedAt: Date.now(),
  };
  let existing: DurableWriteReceipt | undefined;
  for (const candidate of [acceptedPath, path]) {
    try {
      if (!(await checkDirectory(options.directory))) break;
    } catch {
      return recoveryFailure(
        options.operation,
        options.recovery,
        'The receipt directory is unavailable.',
      );
    }
    try {
      existing = durableWriteReceiptSchema.parse(await readReceipt(candidate));
      break;
    } catch (error) {
      if (!hasCode(error, 'ENOENT'))
        return recoveryFailure(
          options.operation,
          options.recovery,
          'The durable write receipt could not be read; reconcile before retrying.',
        );
    }
  }
  if (existing) {
    if (
      existing.operation !== options.operation ||
      existing.endpoint !== options.endpoint ||
      existing.principal !== options.principal ||
      existing.connectionId !== options.connectionId ||
      existing.operationId !== operationId ||
      existing.fingerprint !== fingerprint
    )
      return {
        version: protocolVersion,
        ok: false,
        error: {
          operationId: options.operation,
          code: 'CONFLICT',
          message: 'The write identity is already bound to different inputs.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
          details: { recoveryReceipt: options.recovery },
        },
      };
    return recoveryFailure(
      options.operation,
      options.recovery,
      'A durable write receipt already exists. Reconcile it before retrying.',
    );
  }
  try {
    await persist(options.directory, path, prepared);
  } catch (error) {
    return recoveryFailure(
      options.operation,
      options.recovery,
      hasCode(error, 'EEXIST')
        ? 'A concurrent durable write receipt exists. Reconcile it before retrying.'
        : 'The durable write receipt could not be persisted.',
    );
  }
  const result = await options.invoke();
  if (!result.ok) {
    if (
      (result.error.outcome === 'not-dispatched' &&
        !options.hasDispatched?.()) ||
      result.error.outcome === 'rejected'
    ) {
      await unlink(path).catch(() => undefined);
      return result;
    }
    return {
      ...result,
      error: {
        ...result.error,
        retry: 'reconcile-first',
        outcome: 'unknown',
        details: { ...result.error.details, recoveryReceipt: options.recovery },
      },
    };
  }
  const accepted: DurableWriteReceipt = {
    ...prepared,
    state: 'accepted',
    observedAt: Date.now(),
  };
  try {
    await persist(options.directory, acceptedPath, accepted);
  } catch {
    return recoveryFailure(
      options.operation,
      options.recovery,
      'Temporal accepted the write, but its durable receipt could not be updated.',
    );
  }
  return result;
}

const trackedOperation = durableWriteReceiptSchema.shape.operation;
type ReceiptStore = { endpoint: string; directory: string; principal: string };

export function installDurableWriteReceipts(
  operations: readonly InstalledOperation[],
  store: ReceiptStore,
): InstalledOperation[] {
  return operations.map((operation) => {
    const tracked = trackedOperation.safeParse(operation.descriptor.id);
    if (!tracked.success || !operation.inspect) return operation;
    const inspect = operation.inspect.bind(operation);
    return {
      ...operation,
      async invoke(input, request, call, hooks) {
        const invoke = () => operation.invoke(input, request, call, hooks);
        if (request.principal !== store.principal) return invoke();
        const contract =
          tracked.data === 'workflow.update'
            ? workflowOperations.update
            : tracked.data === 'batch.start'
              ? batchOperations.start
              : batchOperations.stop;
        const parsed = contract.input.safeParse(input);
        if (!parsed.success) return invoke();
        const fields =
          'execution' in parsed.data
            ? {
                execution: parsed.data.execution,
                updateId: parsed.data.updateId,
              }
            : { namespace: parsed.data.namespace, jobId: parsed.data.jobId };
        const recovery =
          inspectWriteReceiptOperation.input.shape.receipt.safeParse({
            operation: tracked.data,
            ...fields,
          });
        if (!recovery.success) return invoke();
        const namespace =
          'execution' in recovery.data && recovery.data.execution
            ? recovery.data.execution.namespace
            : 'namespace' in recovery.data
              ? recovery.data.namespace
              : undefined;
        if (!namespace) return invoke();
        const deadline = AbortSignal.timeout(operationTimeout(call, hooks));
        const signal = AbortSignal.any([
          deadline,
          ...(call?.signal ? [call.signal] : []),
          ...(request.revocation ? [request.revocation] : []),
        ]);
        const evidence = await inspect(input, namespace, request, signal).catch(
          () => undefined,
        );
        if (!evidence)
          return operation.invoke(input, request, { ...call, signal }, hooks);
        if (
          evidence.authorization !== 'allowed' ||
          (request.capability && evidence.capability?.state !== 'supported')
        )
          return invoke();
        let dispatched = false;
        return runWithDurableWriteReceipt({
          ...store,
          connectionId: request.scope.connectionId,
          operation: tracked.data,
          input: parsed.data,
          recovery: recovery.data,
          hasDispatched: () => dispatched,
          invoke: () =>
            operation.invoke(
              input,
              request,
              { ...call, signal },
              {
                ...hooks,
                onDispatch() {
                  dispatched = true;
                  hooks?.onDispatch?.();
                },
              },
            ),
        });
      },
    };
  });
}

export function installWriteReceiptInspection(store: ReceiptStore) {
  return installOperation(
    inspectWriteReceiptOperation,
    async ({ receipt }, context) => {
      const { principal, scope } = context.request;
      if (principal !== store.principal)
        throw new TemporalOperationError({
          operationId: inspectWriteReceiptOperation.descriptor.id,
          code: 'FORBIDDEN',
          message: 'This receipt store belongs to another principal.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      const operationId = writeOperationId(
        receipt.operation,
        store.endpoint,
        receipt,
        principal,
        scope.connectionId,
      );
      if (await checkDirectory(store.directory)) {
        for (const suffix of ['.write.accepted.json', '.write.json']) {
          try {
            const stored = durableWriteReceiptSchema.parse(
              await readReceipt(join(store.directory, operationId + suffix)),
            );
            if (
              stored.operationId !== operationId ||
              stored.endpoint !== store.endpoint ||
              stored.principal !== principal ||
              stored.connectionId !== scope.connectionId ||
              writeOperationId(
                stored.operation,
                store.endpoint,
                stored.recovery,
                principal,
                scope.connectionId,
              ) !== operationId
            )
              throw new Error(
                'The stored receipt is scoped to a different write.',
              );
            return {
              state: stored.state,
              observedAt: stored.observedAt,
              evidence: 'local-receipt' as const,
            };
          } catch (error) {
            if (!hasCode(error, 'ENOENT')) throw error;
          }
        }
      }
      return { state: 'not-found' as const };
    },
  );
}

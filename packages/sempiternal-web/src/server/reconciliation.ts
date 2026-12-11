import { checksumArtifact } from '../artifact-checksum.js';
import {
  reconciliationLifetime,
  reconciliationOperations,
  reconcileObservation,
  sealReconciliationPlan,
  verifyReconciliationPlan,
} from '../reconciliation.js';
import type {
  ReconciliationDesired,
  ReconciliationObservation,
  ReconciliationPlan,
} from '../reconciliation.js';
import { TemporalOperationError } from '../protocol.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';

export type ReconciliationAdapter = {
  read(
    desired: ReconciliationDesired,
    context: CallContext,
  ): Promise<ReconciliationObservation | undefined>;
  apply(
    desired: ReconciliationDesired,
    change: ReconciliationPlan['changes'][number],
    context: CallContext,
  ): Promise<void>;
};

function fail(
  operationId: string,
  code: 'INVALID_INPUT' | 'CONFLICT',
  message: string,
): never {
  throw new TemporalOperationError({
    operationId,
    code,
    message,
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });
}

export function installReconciliation(adapter: ReconciliationAdapter) {
  const { prepare, apply } = reconciliationOperations;
  async function inspect(
    desired: ReconciliationDesired,
    context: CallContext,
    operationId: string,
  ) {
    const observation = await adapter.read(desired, context);
    if (!observation)
      fail(
        operationId,
        'CONFLICT',
        `The ${desired.type} target must already exist.`,
      );
    return reconcileObservation(desired, observation);
  }

  return [
    installOperation(prepare, async ({ desired }, context) => {
      const change = await inspect(desired[0], context, prepare.descriptor.id);
      const preparedAt = Date.now();
      return sealReconciliationPlan({
        version: 1,
        connectionId: context.request.scope.connectionId,
        desired,
        changes: [change],
        preparedAt,
        expiresAt: preparedAt + reconciliationLifetime,
      });
    }),
    installOperation(apply, async ({ plan, confirm }, context) => {
      let verified: ReconciliationPlan;
      try {
        verified = await verifyReconciliationPlan(plan);
      } catch {
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'The reconciliation plan is invalid or has been modified.',
        );
      }
      if (
        confirm !== verified.digest ||
        verified.connectionId !== context.request.scope.connectionId
      )
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'Confirmation and connection must match the reviewed plan.',
        );
      const now = Date.now();
      if (
        verified.expiresAt !== verified.preparedAt + reconciliationLifetime ||
        verified.preparedAt > now ||
        verified.expiresAt <= now
      )
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The reconciliation plan has expired or has an invalid time window.',
        );
      const desired = verified.desired[0];
      const change = await inspect(desired, context, apply.descriptor.id);
      if (
        (await checksumArtifact(change)) !==
        (await checksumArtifact(verified.changes[0]))
      )
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The observed state changed before apply.',
        );
      if (change.type !== 'noop') {
        if (verified.expiresAt <= Date.now())
          fail(
            apply.descriptor.id,
            'CONFLICT',
            'The reconciliation plan expired during review.',
          );
        context.markDispatched();
        await adapter.apply(desired, change, context);
      }
      return { outcome: 'completed' as const, observation: {} };
    }),
  ];
}

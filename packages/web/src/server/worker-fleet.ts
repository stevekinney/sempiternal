import { createHmac, createSecretKey, timingSafeEqual } from 'node:crypto';
import { checksumArtifact } from '../artifact-checksum.js';
import {
  verifyWorkerFleetPlan,
  workerFleetLifetime,
  workerFleetObservationSchema,
  workerFleetOperations,
} from '../worker-fleet.js';
import type {
  WorkerFleetObservation,
  WorkerFleetPlan,
} from '../worker-fleet.js';
import type { TaskQueueReference } from '../references.js';
import { TemporalOperationError } from '../protocol.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';

export type WorkerFleetAdapter = {
  /** Host-owned secret shared by processes that can prepare or apply these plans. */
  planSigningKey: Uint8Array;
  read(
    queue: TaskQueueReference,
    context: CallContext,
  ): Promise<WorkerFleetObservation>;
  apply(
    input: {
      queue: TaskQueueReference;
      replicas: number;
      expected: Pick<WorkerFleetObservation, 'fleetId' | 'revision'>;
    },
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
export function installWorkerFleet(adapter: WorkerFleetAdapter) {
  const { prepare, apply } = workerFleetOperations;
  if (adapter.planSigningKey.byteLength < 32)
    throw new Error(
      'The Worker fleet plan signing key must contain at least 32 bytes.',
    );
  const planKey = createSecretKey(adapter.planSigningKey);
  const sign = (digest: string) =>
    createHmac('sha256', planKey).update(digest, 'hex').digest();
  const inspect = async (queue: TaskQueueReference, context: CallContext) =>
    workerFleetObservationSchema.parse(await adapter.read(queue, context));
  return [
    installOperation(prepare, async ({ desired }, context) => {
      const observed = await inspect(desired.queue, context);
      const preparedAt = Date.now();
      const plan = {
        version: 1 as const,
        connectionId: context.request.scope.connectionId,
        principal: context.request.principal,
        desired,
        observed,
        preparedAt,
        expiresAt: preparedAt + workerFleetLifetime,
      };
      const digest = await checksumArtifact(plan);
      return { ...plan, digest, signature: sign(digest).toString('hex') };
    }),
    installOperation(apply, async ({ plan, confirm }, context) => {
      let verified: WorkerFleetPlan;
      try {
        verified = await verifyWorkerFleetPlan(plan);
        if (
          !timingSafeEqual(
            Buffer.from(verified.signature, 'hex'),
            sign(verified.digest),
          )
        )
          throw new Error('Invalid Worker fleet plan signature.');
      } catch {
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'The worker fleet plan is invalid or has been modified.',
        );
      }
      if (
        confirm !== verified.digest ||
        verified.connectionId !== context.request.scope.connectionId ||
        verified.principal !== context.request.principal
      )
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'Confirmation, principal, and connection must match the reviewed plan.',
        );
      const now = Date.now();
      if (
        verified.expiresAt !== verified.preparedAt + workerFleetLifetime ||
        verified.preparedAt > now ||
        verified.expiresAt <= now
      )
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The worker fleet plan has expired or has an invalid time window.',
        );
      const observed = await inspect(verified.desired.queue, context);
      if (
        (await checksumArtifact(observed)) !==
        (await checksumArtifact(verified.observed))
      )
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The worker fleet changed before apply.',
        );
      if (verified.observed.replicas !== verified.desired.replicas) {
        await context.checkAuthorization(
          apply.descriptor,
          verified.desired.queue,
          { plan, confirm },
        );
        if (verified.expiresAt <= Date.now())
          fail(
            apply.descriptor.id,
            'CONFLICT',
            'The worker fleet plan expired during review.',
          );
        context.markDispatched();
        await adapter.apply(
          {
            queue: verified.desired.queue,
            replicas: verified.desired.replicas,
            expected: {
              fleetId: verified.observed.fleetId,
              revision: verified.observed.revision,
            },
          },
          context,
        );
      }
      return { outcome: 'completed' as const, observation: {} };
    }),
  ];
}

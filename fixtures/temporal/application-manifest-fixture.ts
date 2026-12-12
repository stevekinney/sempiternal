import { defineApplicationManifest, defineOperation } from 'sempiternal-web';
import { readFile, writeFile } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { installOperation } from 'sempiternal-web/server';
import type {
  TemporalOperatorOptions,
  TrustedOperatorExtension,
} from 'sempiternal-web/server';
import { TemporalOperationError } from 'sempiternal-web';
import { z } from 'zod';
import { heldUpdateContract } from './held-update-contract.ts';

export function capacitySampleLog(directory: string, taskQueue: string) {
  return join(
    directory,
    createHash('sha256').update(taskQueue).digest('hex') + '.samples',
  );
}

export function capacityFixture(
  namespace: string,
  taskQueue: string,
  directory: string,
) {
  const observed = {
    fleetId: 'fixture-fleet',
    replicas: 1,
    revision: 'initial',
  };
  const stateFile = (queue: unknown) =>
    join(
      directory,
      createHash('sha256').update(JSON.stringify(queue)).digest('hex'),
    );
  return {
    execution: {
      planOnly: ['schedule.delete'],
      audit({ phase, operationId, resource }) {
        if (
          phase === 'finish' &&
          operationId === 'task-queue.section' &&
          resource.kind === 'task-queue' &&
          resource.taskQueue.startsWith(`${taskQueue}-growth-`)
        )
          appendFileSync(capacitySampleLog(directory, resource.taskQueue), '1');
      },
    },
    taskQueueTelemetry: ({ queue, to }) =>
      Promise.resolve(
        queue.namespace === namespace &&
          queue.taskQueue === `${taskQueue}-capacity`
          ? {
              source: 'capacity-fixture',
              observedAt: to,
              usedSlots: 2,
              availableSlots: 0,
            }
          : undefined,
      ),
    workerFleet: {
      // A deterministic fixture key lets subprocesses share test plans.
      planSigningKey: createHash('sha256').update(directory).digest(),
      async read(queue) {
        const state = await readFile(stateFile(queue), 'utf8').catch(
          (error: unknown) => {
            if (
              z.object({ code: z.literal('ENOENT') }).safeParse(error).success
            )
              return undefined;
            throw error;
          },
        );
        return state === undefined
          ? observed
          : { ...observed, replicas: Number(state), revision: 'changed' };
      },
      async apply({ queue, replicas, expected }) {
        if (
          expected.fleetId !== observed.fleetId ||
          expected.revision !== observed.revision
        )
          throw new Error('Unexpected fixture state');
        try {
          await writeFile(stateFile(queue), String(replicas), { flag: 'wx' });
        } catch (error) {
          if (!z.object({ code: z.literal('EEXIST') }).safeParse(error).success)
            throw error;
          throw new TemporalOperationError({
            operationId: 'worker-fleet.apply',
            code: 'CONFLICT',
            message: 'Fixture fleet changed concurrently.',
            retry: 'do-not-retry',
            outcome: 'rejected',
          });
        }
      },
    },
  } satisfies Pick<
    TemporalOperatorOptions,
    'execution' | 'taskQueueTelemetry' | 'workerFleet'
  >;
}

export const parityExtensionOperation = defineOperation({
  id: 'fixture-extension.inspect',
  family: 'extension',
  behavior: 'read',
  input: z.strictObject({ namespace: z.string() }),
  output: z.strictObject({ namespace: z.string() }),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    connectionId,
    namespace,
  }),
});

export function parityExtension(namespace: string): TrustedOperatorExtension {
  return {
    manifest: {
      version: 1,
      id: 'fixture-extension',
      revision: 'v1',
      namespace,
      operationIds: [parityExtensionOperation.descriptor.id],
    },
    operations: [
      installOperation(parityExtensionOperation, async (input) => input),
    ],
  };
}

export function applicationManifestFixture(
  namespace: string,
  taskQueue: string,
) {
  return defineApplicationManifest({
    version: 1,
    revision: 'held-update-fixture-v1',
    source: 'temporal-toolkit integration fixture',
    workflows: [
      {
        namespace,
        taskQueues: [taskQueue],
        start: z.tuple([z.number().int().positive()]),
        result: z.enum(['first', 'second', 'withdrawn']),
        contract: heldUpdateContract,
      },
    ],
  });
}

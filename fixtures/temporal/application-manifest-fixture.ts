import { defineApplicationManifest, defineOperation } from 'temporal-web';
import { installOperation } from 'temporal-web/server';
import type { TrustedOperatorExtension } from 'temporal-web/server';
import { z } from 'zod';
import { approvalContract } from './approval-contract.ts';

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
    revision: 'approval-fixture-v1',
    source: 'temporal-toolkit integration fixture',
    workflows: [
      {
        namespace,
        taskQueues: [taskQueue],
        start: z.tuple([z.number().int().positive()]),
        result: z.enum(['approved', 'rejected', 'withdrawn']),
        contract: approvalContract,
      },
    ],
  });
}

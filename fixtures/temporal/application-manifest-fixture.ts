import { defineApplicationManifest } from 'temporal-web';
import { z } from 'zod';
import { approvalContract } from './approval-contract.ts';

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

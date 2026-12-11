import {
  applicationManifestOperation,
  TemporalOperationError,
  workflowOperations,
} from 'sempiternal-web';
import type { OperationTransport, WorkflowExecution } from 'sempiternal-web';
import { createReadResource } from 'temporal-svelte';

export async function readApplicationManifestScenario(
  transport: OperationTransport,
  execution: WorkflowExecution,
) {
  const manifest = createReadResource({
    operationId: applicationManifestOperation.descriptor.id,
    readInput: () => ({ namespace: execution.namespace }),
    key: ({ namespace }) => namespace,
    scopeKey: () => transport.context.authorizationKey,
    read: (input, signal) =>
      transport.execute(applicationManifestOperation, input, { signal }),
  });
  try {
    await manifest.refresh();
    const query = workflowOperations.query;
    const call = (values: string[]) =>
      transport.execute(query, {
        execution,
        name: 'decision',
        arguments: { encoding: 'application', values },
      });
    const decision = await call([]);
    try {
      await call(['invalid']);
      throw new Error('Invalid manifest arguments were accepted.');
    } catch (error) {
      if (!(error instanceof TemporalOperationError)) throw error;
      return {
        manifest: manifest.result?.data,
        decision,
        rejection: { code: error.detail.code, outcome: error.detail.outcome },
      };
    }
  } finally {
    manifest.dispose();
  }
}

import { artifactOperations, operationRequestSchema } from 'sempiternal-web';
import type { ConnectionContext, WorkflowExecution } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import { createCommandTracker, createReadResource } from 'temporal-svelte';

export async function artifactTransferScenario(
  execution: WorkflowExecution,
  context: ConnectionContext,
  check: (condition: unknown, message: string) => void,
) {
  const operations = artifactOperations;
  const target = {
    namespace: execution.namespace,
    artifactId: '0a8855be-4fba-4dcb-8e0a-da677bd85668',
  };
  const descriptor = operations.finalize.output.parse({
    ...target,
    kind: 'incident',
    sha256: '0'.repeat(64),
    sizeBytes: 4,
    connectionId: execution.connectionId,
    mediaType: 'application/json',
    encoding: 'utf-8',
    createdAt: 1,
    expiresAt: 2,
    resourceUri: `temporal-artifact:/${target.namespace}/${target.artifactId}/0`,
  });
  let finalized = false;
  const transport = createHttpTransport({
    endpoint: '/temporal',
    context,
    async fetch(_, init) {
      const request = operationRequestSchema.parse(
        JSON.parse(String(init?.body)),
      );
      check(
        request.context.authorizationKey === context.authorizationKey,
        'Missing artifact authorization scope',
      );
      if (request.operation === operations.finalize.descriptor.id) {
        operations.finalize.input.parse(request.input);
        finalized = true;
        return Response.json({ version: 1, ok: true, data: descriptor });
      }
      const { offset } = operations.read.input.parse(request.input);
      check(finalized, 'Staged upload reached the Svelte read resource');
      return Response.json({
        version: 1,
        ok: true,
        data: { artifact: descriptor, data: 'e30=', offset, nextOffset: 2 },
      });
    },
  });
  const scopeKey = () => context.authorizationKey;
  const tracker = createCommandTracker({ scopeKey });
  const resource = createReadResource({
    operationId: operations.read.descriptor.id,
    readInput: () => ({ ...target, offset: 0, limit: 2 }),
    key: () => target.artifactId,
    scopeKey,
    read: (input, signal) =>
      transport.execute(operations.read, input, { signal }),
  });
  try {
    const result = await tracker.run(
      operations.finalize.descriptor,
      operations.finalize.reference(target, context),
      () => transport.execute(operations.finalize, target),
    );
    check(
      result.resourceUri === descriptor.resourceUri,
      'Svelte lost the finalized artifact handle',
    );
    await resource.refresh();
    const range = resource.result?.data;
    check(
      range?.artifact.artifactId === target.artifactId &&
        range.nextOffset === 2,
      'Svelte lost the artifact offset or descriptor',
    );
  } finally {
    resource.dispose();
    tracker.dispose();
  }
}

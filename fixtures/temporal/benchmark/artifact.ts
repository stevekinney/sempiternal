import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Client } from '@temporalio/client';
import { createAdaptorServer } from '@hono/node-server';
import { createHttpTransport } from 'sempiternal-web/http';
import { artifactOperations, incidentCaptureOperation } from 'sempiternal-web';
import {
  createHttpHandler,
  createTemporalOperator,
  type RequestContext,
} from 'sempiternal-web/server';
import { seededBytes, type OfferContext } from './runner.ts';

export async function makeArtifactTrial(
  client: Client,
  namespace: string,
  directory: string,
  seed: number,
) {
  const context: RequestContext = {
    principal: 'benchmark',
    scope: { connectionId: 'benchmark', authorizationKey: 'benchmark' },
    authorize: ({ resource }) =>
      'namespace' in resource && resource.namespace === namespace
        ? 'allowed'
        : 'forbidden',
  };
  const { executor } = createTemporalOperator(client, {
    identity: context.principal,
    artifactStore: { directory, partition: namespace },
  });
  const server = createAdaptorServer({
    fetch: (request) => handler(request),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => context,
  });
  const transport = createHttpTransport({
    context: context.scope,
    endpoint: origin,
    headers: () => ({ origin }),
  });

  const unavailable = { state: 'unavailable', code: 'NOT_FOUND' };
  const template = incidentCaptureOperation.output.parse({
    version: 1,
    capturedAt: 0,
    execution: {
      kind: 'workflow-execution',
      connectionId: 'benchmark',
      namespace,
      workflowId: 'synthetic-incident',
      runId: '00000000-0000-4000-8000-000000000000',
    },
    workflow: {
      status: 'running',
      statusCode: 1,
      workflowType: 'SyntheticArtifact',
    },
    history: unavailable,
    taskQueue: unavailable,
    workers: {
      state: 'captured',
      data: {
        workflowPollers: {
          state: 'captured',
          data: Array.from({ length: 2048 }, (_, index) => ({
            identity: seededBytes(
              seed,
              `artifact-poller:${index}`,
              220,
            ).toString('hex'),
            ratePerSecond: 1,
          })),
        },
        activityPollers: unavailable,
        inventory: unavailable,
      },
    },
  });
  const encoded = JSON.stringify(template);
  assert.ok(Buffer.byteLength(encoded) <= 1_048_576);
  const bytes = Buffer.from(encoded.padEnd(1_048_576, ' '));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const operations = artifactOperations;
  return {
    async transfer(sample: OfferContext) {
      const { signal } = sample;
      const { artifactId } = await transport.execute(
        operations.begin,
        {
          namespace,
          kind: 'incident',
          sizeBytes: bytes.length,
          sha256,
        },
        { signal },
      );
      sample.admit();
      const target = { namespace, artifactId };
      try {
        const chunk = 64 * 1024;
        for (let offset = 0; offset < bytes.length; offset += chunk) {
          const data = bytes
            .subarray(offset, offset + chunk)
            .toString('base64');
          const result = await transport.execute(
            operations.append,
            { ...target, offset, data },
            { signal },
          );
          assert.equal(result.receivedBytes, offset + chunk);
        }
        const descriptor = await transport.execute(
          operations.finalize,
          target,
          { signal },
        );
        assert.equal(descriptor.sha256, sha256);
        assert.equal(descriptor.namespace, namespace);
        assert.equal(descriptor.connectionId, context.scope.connectionId);
        const downloaded: Buffer[] = [];
        for (let offset: number | undefined = 0; offset !== undefined;) {
          const part: { data: string; nextOffset?: number } =
            await transport.execute(
              operations.read,
              { ...target, offset, limit: chunk },
              { signal },
            );
          downloaded.push(Buffer.from(part.data, 'base64'));
          if (part.nextOffset !== undefined)
            assert.ok(part.nextOffset > offset);
          offset = part.nextOffset;
        }
        assert.deepEqual(Buffer.concat(downloaded), bytes);
        sample.milestone('round-trip', Date.now(), 15_000);
      } finally {
        await transport.execute(operations.discard, target, {
          signal: AbortSignal.timeout(5_000),
        });
      }
    },
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

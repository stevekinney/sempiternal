import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { Client, Connection } from '@temporalio/client';
import { z } from 'zod';
import { artifactOperations } from '../src/artifacts.js';
import { sealReplayCorpus } from '../src/replay-corpus.js';
import type { RequestContext } from '../src/server/authorization.js';
import { createTemporalOperator } from '../src/server/operator.js';

const namespace = 'default';
const request: RequestContext = {
  principal: 'owner',
  scope: { connectionId: 'local', authorizationKey: 'run-reference-fixture' },
  authorize: () => 'allowed',
};
const success = z.object({ ok: z.literal(true), data: z.unknown() });

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'temporal-artifact-runs-'));
  const connection = Connection.lazy({ address: '127.0.0.1:1' });
  t.after(async () => {
    await connection.close();
    await rm(root, { recursive: true, force: true });
  });
  const { executor } = createTemporalOperator(new Client({ connection }), {
    identity: 'artifact-run-test',
    artifactStore: { directory: join(root, 'artifacts') },
  });
  const call = (operation: string, input: unknown) =>
    executor.execute(operation, input, request.scope, request);
  async function upload(reference: { workflowId?: string; runId?: string }) {
    const data = Buffer.from(
      JSON.stringify(
        await sealReplayCorpus({
          version: 1,
          mode: 'replay-corpus',
          capturedAt: Date.now(),
          selection: {
            kind: 'exact',
            source: 'history',
            connectionId: request.scope.connectionId,
            namespace,
          },
          entries: [
            {
              state: 'unavailable',
              execution: {
                namespace,
                workflowId: 'example',
                runId: randomUUID(),
                connectionId: request.scope.connectionId,
                kind: 'workflow-execution',
              },
              reason: 'export',
              code: 'NOT_FOUND',
            },
          ],
        }),
      ),
    );
    const begun = artifactOperations.begin.output.parse(
      success.parse(
        await call('artifact.begin', {
          namespace,
          kind: 'replay-corpus',
          sizeBytes: data.length,
          sha256: createHash('sha256').update(data).digest('hex'),
          ...reference,
        }),
      ).data,
    );
    const target = { namespace, artifactId: begun.artifactId };
    await call('artifact.append', {
      ...target,
      offset: 0,
      data: data.toString('base64'),
    });
    return success.parse(await call('artifact.finalize', target)).data;
  }
  return { call, upload };
}

test('an artifact names the run it was begun for, and a list filtered by that run returns only it', async (t) => {
  const { call, upload } = await fixture(t);
  const runId = randomUUID();
  const mine = artifactOperations.finalize.output.parse(
    await upload({ workflowId: 'order-1', runId }),
  );
  await upload({ workflowId: 'order-1', runId: randomUUID() });
  await upload({});
  assert.equal(mine.workflowId, 'order-1');
  assert.equal(mine.runId, runId);
  const listed = artifactOperations.list.output.parse(
    success.parse(
      await call('artifact.list', { namespace, workflowId: 'order-1', runId }),
    ).data,
  );
  assert.deepEqual(
    listed.artifacts.map(({ artifactId }) => artifactId),
    [mine.artifactId],
  );
});

test('an unfiltered list and an artifact begun without a run keep working as before', async (t) => {
  const { call, upload } = await fixture(t);
  const plain = artifactOperations.finalize.output.parse(await upload({}));
  await upload({ workflowId: 'order-2', runId: randomUUID() });
  assert.equal(plain.runId, undefined);
  const listed = artifactOperations.list.output.parse(
    success.parse(await call('artifact.list', { namespace })).data,
  );
  assert.equal(listed.artifacts.length, 2);
});

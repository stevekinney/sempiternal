import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  access,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { Client, Connection } from '@temporalio/client';
import { artifactOperations } from '../src/artifacts.js';
import { sealReplayCorpus } from '../src/replay-corpus.js';
import { createTemporalOperator } from '../src/server/operator.js';
import type { RequestContext } from '../src/server/authorization.js';
import { z } from 'zod';

const operations = artifactOperations;
const success = z.object({ ok: z.literal(true), data: z.unknown() });
const namespace = 'default';
const scope = { connectionId: 'local', authorizationKey: 'artifact-fixture' };
const request: RequestContext = {
  principal: 'owner',
  scope,
  authorize: ({ resource }) =>
    'namespace' in resource && resource.namespace !== namespace
      ? 'forbidden'
      : 'allowed',
};
const failure = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string(), message: z.string() }),
});

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'temporal-artifacts-'));
  const directory = join(root, 'artifacts');
  const connection = Connection.lazy({
    address: '127.0.0.1:1',
    interceptors: [],
  });
  t.after(async () => {
    await connection.close();
    await rm(root, { recursive: true, force: true });
  });
  const { executor } = createTemporalOperator(new Client({ connection }), {
    identity: 'artifact-test',
    artifactStore: { directory, maximumBytes: 2048, capacityBytes: 2048 },
  });
  const call = (operation: string, input: unknown, context = request) =>
    executor.execute(operation, input, context.scope, context);
  async function begin(
    data: Buffer,
    sha256 = createHash('sha256').update(data).digest('hex'),
  ) {
    const result = operations.begin.output.parse(
      success.parse(
        await call('artifact.begin', {
          namespace,
          kind: 'replay-corpus',
          sizeBytes: data.length,
          sha256,
        }),
      ).data,
    );
    return { namespace, artifactId: result.artifactId };
  }
  return { root, directory, call, begin };
}

test('finalization rejects bad digests, malformed JSON, and out-of-scope corpora', async (t) => {
  const { call, begin } = await fixture(t);
  const bytes = Buffer.from('this is not json');
  for (const [input, hash, expectation] of [
    [bytes, '0'.repeat(64), /SHA-256/],
    [bytes, undefined, /UTF-8 JSON/],
  ] as const) {
    const target = await begin(input, hash);
    assert.equal(
      (
        await call('artifact.append', {
          ...target,
          offset: 0,
          data: input.toString('base64'),
        })
      ).ok,
      true,
    );
    const result = failure.parse(await call('artifact.finalize', target));
    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.match(result.error.message, expectation);
    assert.equal(
      failure.parse(await call('artifact.read', target)).error.code,
      'CONFLICT',
    );
    assert.deepEqual(
      success.parse(await call('artifact.discard', target)).data,
      { discarded: true },
    );
  }
  const corpus = await sealReplayCorpus({
    version: 1,
    mode: 'replay-corpus',
    capturedAt: Date.now(),
    selection: {
      kind: 'exact',
      source: 'history',
      connectionId: 'different',
      namespace,
    },
    entries: [
      {
        state: 'unavailable',
        execution: {
          namespace,
          workflowId: 'example',
          runId: randomUUID(),
          connectionId: 'different',
          kind: 'workflow-execution',
        },
        reason: 'export',
        code: 'NOT_FOUND',
      },
    ],
  });
  const serialized = Buffer.from(JSON.stringify(corpus));
  const target = await begin(serialized);
  await call('artifact.append', {
    ...target,
    offset: 0,
    data: serialized.toString('base64'),
  });
  assert.match(
    failure.parse(await call('artifact.finalize', target)).error.message,
    /outside the declared scope/,
  );
  assert.deepEqual(
    success.parse(await call('artifact.list', { namespace })).data,
    { artifacts: [] },
  );
});

test('reservations and uploads enforce size and capacity', async (t) => {
  const { call, begin } = await fixture(t);
  const metadata = { namespace, kind: 'replay-corpus', sha256: '0'.repeat(64) };
  assert.equal(
    failure.parse(
      await call('artifact.begin', {
        ...metadata,
        sizeBytes: 2049,
      }),
    ).error.code,
    'INVALID_INPUT',
  );
  const first = await begin(Buffer.alloc(1024));
  assert.equal(
    failure.parse(
      await call('artifact.begin', {
        ...metadata,
        sizeBytes: 1025,
      }),
    ).error.code,
    'CONFLICT',
  );
  assert.equal(
    failure.parse(
      await call('artifact.append', {
        ...first,
        offset: 1,
        data: Buffer.alloc(1).toString('base64'),
      }),
    ).error.code,
    'CONFLICT',
  );
  assert.equal(
    failure.parse(
      await call('artifact.append', {
        ...first,
        offset: 0,
        data: Buffer.alloc(1025).toString('base64'),
      }),
    ).error.code,
    'INVALID_INPUT',
  );
  assert.deepEqual(success.parse(await call('artifact.discard', first)).data, {
    discarded: true,
  });
  assert.ok(await begin(Buffer.alloc(2048)));
});

test('the transfer directory never resolves caller paths or links as artifact data', async (t) => {
  const { root, directory, call, begin } = await fixture(t);
  const target = await begin(Buffer.from('data'));
  assert.equal(
    failure.parse(
      await call('artifact.append', {
        namespace,
        artifactId: '../outside',
        offset: 0,
        data: 'YQ==',
      }),
    ).error.code,
    'INVALID_INPUT',
  );
  const file = join(directory, target.artifactId, 'data');
  const outside = join(root, 'outside');
  await writeFile(outside, 'private data', { mode: 0o600 });
  await rm(file);
  await symlink(outside, file);
  assert.equal(
    failure.parse(
      await call('artifact.append', {
        ...target,
        offset: 0,
        data: 'YQ==',
      }),
    ).error.code,
    'INTERNAL',
  );
  assert.equal(await readFile(outside, 'utf8'), 'private data');
  assert.equal(
    failure.parse(
      await call('artifact.read', {
        ...target,
        namespace: 'outside',
      }),
    ).error.code,
    'FORBIDDEN',
  );
});

test('expired uploads are inaccessible and the next upload reclaims capacity', async (t) => {
  const { call, begin, directory } = await fixture(t);
  const target = await begin(Buffer.alloc(2048));
  const path = join(directory, target.artifactId, 'manifest.json');
  const record = z
    .looseObject({ artifact: z.looseObject({ expiresAt: z.number() }) })
    .parse(JSON.parse(await readFile(path, 'utf8')));
  record.artifact.expiresAt = Date.now() - 1;
  await writeFile(path, JSON.stringify(record));
  const expired = await call('artifact.finalize', target);
  assert.equal(failure.parse(expired).error.code, 'NOT_FOUND');
  const next = await begin(Buffer.alloc(2048));
  assert.notEqual(next.artifactId, target.artifactId);
  await assert.rejects(access(path), { code: 'ENOENT' });
});

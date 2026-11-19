import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpCodec, projectPayload } from '../src/codecs.js';
import { bytesToBase64, TemporalOperationError } from '../src/index.js';
import type { WirePayload } from '../src/index.js';

const encoded = (value: string) =>
  bytesToBase64(new TextEncoder().encode(value));
const plain: WirePayload = {
  metadata: { encoding: encoded('json/plain') },
  data: encoded('null'),
};
const compressed: WirePayload = {
  metadata: { encoding: encoded('fixture/compressed') },
  data: encoded('ciphertext'),
};
const provenance = {
  configurationId: 'configured-codec',
  mode: 'browser-http' as const,
  context: {
    namespace: 'owned',
    connectionId: 'local',
    authorizationKey: 'viewer',
  },
};

test('codec uses configured namespace and credentials and leaves wire payload unchanged', async () => {
  const codec = createHttpCodec({
    endpoint: 'https://codec.example/codec',
    provenance,
    fetch: async (location, parameters) => {
      assert.equal(String(location), 'https://codec.example/codec/decode');
      assert.equal(
        new Headers(parameters?.headers).get('x-namespace'),
        'owned',
      );
      assert.equal(new Headers(parameters?.headers).get('authorization'), null);
      assert.equal(parameters?.credentials, 'omit');
      assert.deepEqual(JSON.parse(String(parameters?.body)), {
        payloads: [compressed],
      });
      return Response.json({ payloads: [plain] });
    },
  });
  const [decoded] = await codec.decode([compressed]);
  assert.ok(decoded);
  const projection = projectPayload(
    {
      resource: {
        kind: 'namespace',
        namespace: 'owned',
        connectionId: 'local',
      },
      fieldPath: ['result'],
      payload: compressed,
    },
    { payload: decoded, provenance },
  );
  assert.deepEqual(projection.original.payload, compressed);
  assert.deepEqual(projection.interpretation, {
    state: 'interpreted',
    encoding: 'json/plain',
    value: null,
  });
});

test('external storage does not resolve on ordinary decode and authorized lazy resolution is explicit', async () => {
  const storage: WirePayload = { externalPayloads: [{ sizeBytes: '12' }] };
  const locations: string[] = [];
  const codec = createHttpCodec({
    endpoint: 'https://codec.example',
    storageAware: true,
    provenance,
    fetch: async (location) => {
      const url = new URL(String(location));
      locations.push(url.pathname + url.search);
      return Response.json({
        payloads: [url.pathname === '/download' ? plain : storage],
      });
    },
  });
  assert.deepEqual(await codec.decode([storage]), [storage]);
  assert.deepEqual(await codec.download(storage), plain);
  assert.deepEqual(locations, [
    '/decode?preserveStorageRefs=true',
    '/download',
  ]);
  const conventional = createHttpCodec({
    endpoint: 'https://codec.example',
    provenance,
  });
  await assert.rejects(conventional.decode([storage]), /does not support/);
});

test('codec authentication and malformed payload results have separate errors', async () => {
  for (const [response, code] of [
    [new Response(null, { status: 401 }), 'UNAUTHENTICATED'],
    [Response.json({ payloads: [] }), 'CODEC'],
  ] as const) {
    const codec = createHttpCodec({
      endpoint: 'https://codec.example',
      provenance,
      fetch: async () => response,
    });
    await assert.rejects(
      codec.decode([plain]),
      (error) =>
        error instanceof TemporalOperationError && error.detail.code === code,
    );
  }
});

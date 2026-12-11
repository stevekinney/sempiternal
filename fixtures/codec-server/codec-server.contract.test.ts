import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { bytesToBase64, TemporalOperationError } from 'sempiternal-web';
import { createHttpCodec, interpretPayload } from 'sempiternal-web/codecs';
import { startCodecServer } from 'sempiternal-web/server';

test('loopback codec compresses, decodes, isolates bad bytes, and requires its own credentials', async () => {
  const token = randomUUID();
  await using server = await startCodecServer({
    allowedOrigins: ['http://127.0.0.1:8233'],
    maxBytes: 16_384,
    authorize(request, { namespace }) {
      if (request.headers.get('authorization') !== `Bearer ${token}`)
        return 'unauthenticated';
      return namespace === 'owned' ? 'allowed' : 'forbidden';
    },
    codec: {
      async encode(payloads) {
        return payloads.map((payload) => ({
          ...payload,
          data: gzipSync(payload.data ?? new Uint8Array()),
        }));
      },
      async decode(payloads) {
        return payloads.map((payload) => ({
          ...payload,
          data: gunzipSync(payload.data ?? new Uint8Array(), {
            maxOutputLength: 16_384,
          }),
        }));
      },
    },
  });
  const endpoint = server.address;
  const preflight = await fetch(`${endpoint}/decode`, {
    method: 'OPTIONS',
    headers: { origin: 'http://127.0.0.1:8233' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get('access-control-allow-origin'),
    'http://127.0.0.1:8233',
  );
  assert.equal(
    (
      await fetch(`${endpoint}/decode`, {
        method: 'OPTIONS',
        headers: { origin: 'https://untrusted.example' },
      })
    ).status,
    403,
  );
  const provenance = {
    configurationId: 'local-gzip-test',
    mode: 'server-http' as const,
    context: {
      connectionId: 'fixture',
      authorizationKey: 'codec-owner',
      namespace: 'owned',
    },
  };
  const text = (value: string) =>
    bytesToBase64(new TextEncoder().encode(value));
  const payload = {
    metadata: { encoding: text('json/plain') },
    data: text('{"value":null}'),
  };
  const codec = createHttpCodec({
    endpoint,
    provenance,
    headers: () => ({ authorization: `Bearer ${token}` }),
  });
  const [encoded] = await codec.encode([payload]);
  assert.ok(encoded);
  assert.notEqual(encoded.data, payload.data);
  assert.deepEqual(await codec.decode([encoded]), [payload]);
  const invalid = createHttpCodec({ endpoint, provenance });
  await assert.rejects(
    invalid.decode([encoded]),
    (error) =>
      error instanceof TemporalOperationError &&
      error.detail.code === 'UNAUTHENTICATED',
  );
  await assert.rejects(
    codec.decode([payload]),
    (error) =>
      error instanceof TemporalOperationError && error.detail.code === 'CODEC',
  );
  assert.deepEqual(interpretPayload(payload), {
    state: 'interpreted',
    encoding: 'json/plain',
    value: { value: null },
  });
});

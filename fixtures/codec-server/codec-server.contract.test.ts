import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { gunzipSync, gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { z } from 'zod';
import {
  base64ToBytes,
  bytesToBase64,
  payloadSchema,
  TemporalOperationError,
} from 'temporal-integration';
import { createHttpCodec, interpretPayload } from 'temporal-integration/codecs';

test('loopback codec compresses, decodes, isolates bad bytes, and requires its own credentials', async () => {
  const token = randomUUID();
  const server = createServer(async (request, response) => {
    if (
      request.headers.authorization !== `Bearer ${token}` ||
      request.headers['x-namespace'] !== 'owned'
    ) {
      response.writeHead(401).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const value of request) {
        const chunk = Buffer.from(value);
        if ((length += chunk.byteLength) > 16_384)
          throw new Error('Fixture request limit');
        chunks.push(chunk);
      }
      const input = z
        .object({ payloads: z.array(payloadSchema).max(10) })
        .parse(JSON.parse(Buffer.concat(chunks).toString()));
      const payloads = input.payloads.map((payload) => ({
        ...payload,
        data:
          request.url === '/encode'
            ? bytesToBase64(gzipSync(base64ToBytes(payload.data ?? '')))
            : bytesToBase64(
                gunzipSync(base64ToBytes(payload.data ?? ''), {
                  maxOutputLength: 16_384,
                }),
              ),
      }));
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ payloads }));
    } catch {
      response.writeHead(422).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}`;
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
        error instanceof TemporalOperationError &&
        error.detail.code === 'CODEC',
    );
    assert.deepEqual(interpretPayload(payload), {
      state: 'interpreted',
      encoding: 'json/plain',
      value: { value: null },
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { PayloadCodec } from '@temporalio/common';
import proto from '@temporalio/proto';

export const encryptedEncoding = 'binary/fixture-aes-gcm-gzip';
const { Payload } = proto.temporal.api.common.v1;

export function fixtureCodec(key?: Buffer): PayloadCodec {
  return {
    async encode(payloads) {
      return payloads.map((payload) => {
        if (!key || (payload.data?.byteLength ?? 0) < 32_768) return payload;
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, nonce);
        const compressed = gzipSync(Payload.encode(payload).finish());
        const ciphertext = Buffer.concat([
          cipher.update(compressed),
          cipher.final(),
        ]);
        return {
          metadata: { encoding: Buffer.from(encryptedEncoding) },
          data: Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]),
        };
      });
    },
    async decode(payloads) {
      return payloads.map((payload) => {
        if (
          Buffer.from(payload.metadata?.encoding ?? []).toString() !==
          encryptedEncoding
        )
          return payload;
        if (!key) throw new Error('Fixture codec key is unavailable');
        const data = Buffer.from(payload.data ?? []);
        const decipher = createDecipheriv(
          'aes-256-gcm',
          key,
          data.subarray(0, 12),
        );
        decipher.setAuthTag(data.subarray(12, 28));
        return Payload.decode(
          gunzipSync(
            Buffer.concat([
              decipher.update(data.subarray(28)),
              decipher.final(),
            ]),
            { maxOutputLength: 4_000_000 },
          ),
        );
      });
    },
  };
}

import { z } from 'zod';

export type WireValue =
  null | boolean | number | string | WireValue[] | WireRecord;
export type WireRecord = { [field: string]: WireValue };
export type Decimal = string;

export const decimalSchema = z.string().regex(/^(?:0|-?[1-9][0-9]*)$/);
export const eventIdSchema = z.string().regex(/^[1-9][0-9]*$/);
export const base64Schema = z.base64();
export const wireValueSchema: z.ZodType<WireValue, WireValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(wireValueSchema),
    wireRecordSchema,
  ]),
);
export const wireRecordSchema: z.ZodType<WireRecord, WireRecord> = z.record(
  z.string(),
  wireValueSchema,
);

export const preciseTimeSchema = z.object({
  seconds: decimalSchema,
  nanos: z.number().int(),
});
export type PreciseTime = z.infer<typeof preciseTimeSchema>;

/** Convert precision-preserving timestamps or durations for approximate display. */
export function approximateMilliseconds({
  seconds,
  nanos,
}: PreciseTime): number {
  return Number(seconds) * 1000 + nanos / 1_000_000;
}

/** Encode arbitrary bytes without requiring Buffer or a Node runtime. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

/** Decode standard base64 and preserve every byte. */
export function base64ToBytes(encoded: string): Uint8Array {
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}

export const payloadSchema = z.strictObject({
  metadata: z.record(z.string(), base64Schema).optional(),
  data: base64Schema.optional(),
  externalPayloads: z.array(wireRecordSchema).optional(),
});
export type WirePayload = z.infer<typeof payloadSchema>;

export const messageInputSchema = z.discriminatedUnion('encoding', [
  z.strictObject({
    encoding: z.literal('application'),
    values: z.array(wireValueSchema).max(128),
  }),
  z.strictObject({
    encoding: z.literal('wire'),
    payloads: z.array(payloadSchema).max(128),
  }),
]);
export type MessageInput = z.infer<typeof messageInputSchema>;

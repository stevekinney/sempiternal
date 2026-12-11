import { z } from 'zod';
import { inspectFailure, temporalFailureSchema } from './failure.js';
import { payloadSchema, wireRecordSchema } from './wire.js';
import type { WirePayload, WireRecord, WireValue } from './wire.js';

const failureOutcome = z.strictObject({
  type: z.literal('failure'),
  failure: temporalFailureSchema,
});
export const payloadsOutcomeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('success'),
    payloads: z.array(payloadSchema),
  }),
  failureOutcome,
]);
export const singlePayloadOutcomeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('success'),
    payloads: z.tuple([payloadSchema]),
  }),
  failureOutcome,
]);

const payloadList = z.object({ payloads: z.array(payloadSchema).default([]) });

function inspectOutcome<Payloads extends WirePayload[]>(
  result: WireValue | undefined,
  failure: WireValue | undefined,
  payloads: (value: WireValue) => Payloads,
) {
  if ((result == null) === (failure == null))
    throw new Error(
      'Execution outcome must contain exactly one result or failure',
    );
  return result != null
    ? { type: 'success' as const, payloads: payloads(result) }
    : {
        type: 'failure' as const,
        failure: inspectFailure(wireRecordSchema.parse(failure)),
      };
}

export function inspectPayloadsOutcome(
  raw: WireRecord,
  resultField: 'success' | 'result',
) {
  return inspectOutcome(
    raw[resultField],
    raw.failure,
    (value) => payloadList.parse(value).payloads,
  );
}

export function inspectSinglePayloadOutcome(raw: WireRecord) {
  return inspectOutcome(raw.result, raw.failure, (value): [WirePayload] => [
    payloadSchema.parse(value),
  ]);
}

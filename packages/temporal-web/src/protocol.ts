import { z } from 'zod';
import {
  connectionContextSchema,
  resourceReferenceSchema,
} from './references.js';
import { wireRecordSchema } from './wire.js';

export const protocolVersion = 1;

export const errorCodeSchema = z.enum([
  'INVALID_INPUT',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'UNSUPPORTED',
  'DISABLED',
  'CAPABILITY_UNKNOWN',
  'UNAVAILABLE',
  'DEADLINE_EXCEEDED',
  'CANCELED',
  'INVALID_RESPONSE',
  'CODEC',
  'UNKNOWN_OUTCOME',
  'INTERNAL',
]);
export const dispatchOutcomeSchema = z.enum([
  'not-dispatched',
  'rejected',
  'accepted',
  'completed',
  'unknown',
]);
export const retryGuidanceSchema = z.enum([
  'safe-to-retry',
  'reconcile-first',
  'do-not-retry',
  'unknown',
]);

export const operationErrorSchema = z.strictObject({
  code: errorCodeSchema,
  operationId: z.string(),
  resource: resourceReferenceSchema.optional(),
  message: z.string().max(2048),
  grpcCode: z.number().int().optional(),
  details: wireRecordSchema.optional(),
  correlation: wireRecordSchema.optional(),
  retry: retryGuidanceSchema,
  outcome: dispatchOutcomeSchema,
});
export type OperationError = z.infer<typeof operationErrorSchema>;
export type DispatchOutcome = z.infer<typeof dispatchOutcomeSchema>;
export type RetryGuidance = z.infer<typeof retryGuidanceSchema>;

export const capabilitySchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('supported'),
    maturity: z.enum(['stable', 'preview']),
  }),
  z.strictObject({
    state: z.enum(['unknown', 'disabled', 'unsupported', 'forbidden']),
    reason: z.string(),
  }),
]);
export type Capability = z.infer<typeof capabilitySchema>;

export const operationRequestSchema = z.strictObject({
  version: z.literal(protocolVersion),
  operation: z.string().min(1).max(128),
  context: connectionContextSchema,
  input: z.unknown(),
});

/**
 * A guarded write also returns the receipt that names the request, beside the result, so a caller
 * can reconcile an outcome it never saw. The envelope accepts the receipt and nothing else extra.
 */
export const startReceiptSchema = z.strictObject({
  operationId: z.string(),
  requestId: z.string(),
  runId: z.string().optional(),
});
const envelopeReceiptSchema = startReceiptSchema;

export const successSchema = z.strictObject({
  version: z.literal(protocolVersion),
  ok: z.literal(true),
  data: z.unknown(),
  receipt: envelopeReceiptSchema.optional(),
});

export const failureSchema = z.strictObject({
  version: z.literal(protocolVersion),
  ok: z.literal(false),
  error: operationErrorSchema,
  receipt: envelopeReceiptSchema.optional(),
});
/** The envelope as the schemas above accept it: a result or an error, each with the optional receipt. */
export type OperationEnvelope<Output> =
  | {
      version: typeof protocolVersion;
      ok: true;
      data: Output;
      receipt?: z.infer<typeof envelopeReceiptSchema>;
    }
  | z.infer<typeof failureSchema>;

export class TemporalOperationError extends Error {
  constructor(
    readonly detail: OperationError,
    options?: ErrorOptions,
  ) {
    super(detail.message, options);
    this.name = 'TemporalOperationError';
  }
}

/** Superseded observations end with a cancellation error and leave replacement state alone. */
export function canceled(operationId: string) {
  return new TemporalOperationError({
    code: 'CANCELED',
    operationId,
    message: 'The observation was canceled.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });
}

const errorStatuses: Record<OperationError['code'], number> = {
  INVALID_INPUT: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNSUPPORTED: 501,
  DISABLED: 409,
  CAPABILITY_UNKNOWN: 503,
  UNAVAILABLE: 503,
  DEADLINE_EXCEEDED: 504,
  CANCELED: 499,
  INVALID_RESPONSE: 502,
  CODEC: 422,
  UNKNOWN_OUTCOME: 502,
  INTERNAL: 500,
};
export const operationErrorStatus = (error: Pick<OperationError, 'code'>) =>
  errorStatuses[error.code];

/** Unwrap the same success/failure envelope when a host owns the transport. */
export function unwrapOperationEnvelope<Output>(
  response: OperationEnvelope<Output>,
): Output {
  if (!response.ok) throw new TemporalOperationError(response.error);
  return response.data;
}

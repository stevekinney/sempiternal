import { z } from 'zod';
import { failureDefinitions } from './failure-definitions.js';
import { payloadSchema } from './wire.js';
import type { WirePayload, WireRecord } from './wire.js';

type FailureKind = keyof typeof failureDefinitions;
type FailureInfo =
  | {
      [Kind in FailureKind]: {
        type: Kind;
        attributes: z.output<(typeof failureDefinitions)[Kind][1]>;
      };
    }[FailureKind]
  | { type: 'unspecified' };

/** A recorded failure with one typed detail variant and an independent cause. */
export type TemporalFailure = {
  message?: string;
  source?: string;
  stackTrace?: string;
  encodedAttributes?: WirePayload;
  info: FailureInfo;
  cause?: TemporalFailure;
};

const variants = Object.entries(failureDefinitions);
const failureInfoSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('unspecified') }),
  ...variants.map(([type, [, attributes]]) =>
    z.strictObject({ type: z.literal(type), attributes }),
  ),
]) as z.ZodType<FailureInfo, FailureInfo>;

/** Validate the failure projection, including its recorded cause chain. */
export const temporalFailureSchema: z.ZodType<
  TemporalFailure,
  TemporalFailure
> = z.strictObject({
  message: z.string().optional(),
  source: z.string().optional(),
  stackTrace: z.string().optional(),
  encodedAttributes: payloadSchema.optional(),
  info: failureInfoSchema,
  cause: z.lazy(() => temporalFailureSchema).optional(),
});

function project(raw: WireRecord): unknown {
  const members = variants.filter(([, [field]]) => raw[field] != null);
  if (members.length > 1) throw new Error('Failure has multiple info variants');
  const member = members[0];
  const { cause } = raw;
  if (cause != null && (typeof cause !== 'object' || Array.isArray(cause)))
    throw new Error('Failure cause must be a recorded failure');
  return {
    message: raw.message,
    source: raw.source,
    stackTrace: raw.stackTrace,
    encodedAttributes: raw.encodedAttributes,
    info: member
      ? { type: member[0], attributes: raw[member[1][0]] }
      : { type: 'unspecified' },
    cause: cause == null ? undefined : project(cause),
  };
}

/** Project the wire failure into a tagged value while preserving encoded payloads. */
export function inspectFailure(raw: WireRecord): TemporalFailure {
  return temporalFailureSchema.parse(project(raw));
}

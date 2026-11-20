import { z } from 'zod';
import { defineOperation } from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { identifierSchema, namespaceSchema } from '../references.js';
import { base64Schema, preciseTimeSchema, wireRecordSchema } from '../wire.js';
import { acknowledgementSchema, pageInput } from '../workflow.js';

export const namespaceInput = { namespace: namespaceSchema };
export const name = identifierSchema;
export const requestId = { requestId: name };
export const criteria = {
  ...namespaceInput,
  query: z.string().max(65_536).optional(),
  ...pageInput,
};
export const operationalPage = z.strictObject({
  entries: z.array(wireRecordSchema),
  cursor: base64Schema.optional(),
  observation: wireRecordSchema,
});
export const durationSchema = preciseTimeSchema.refine(
  ({ seconds, nanos }) =>
    BigInt(seconds) >= 0n &&
    BigInt(seconds) <= 315576000000n &&
    nanos >= 0 &&
    nanos < 1_000_000_000,
);

export function namespaceReference(
  { namespace }: { namespace: string },
  { connectionId }: ConnectionContext,
): ResourceReference {
  return { kind: 'namespace', connectionId, namespace };
}

type ReadOptions<Input extends z.ZodType> = {
  id: string;
  input: Input;
  reference: (
    input: z.output<Input>,
    context: ConnectionContext,
  ) => ResourceReference;
};

/** Define a read with a validated observation. */
export function observedRead<Input extends z.ZodType, Output extends z.ZodType>(
  options: ReadOptions<Input>,
  output: Output,
) {
  return defineOperation({
    ...options,
    family: options.id.split('.')[0]!,
    behavior: 'read',
    output,
  });
}

/** Define a request for an acknowledgement, with policy scoped to its validated target. */
export function rawCommand<Input extends z.ZodType>(
  options: ReadOptions<Input>,
  invalidates: string[],
  idempotency: 'none' | 'request-id' | 'operation-specific' = 'none',
) {
  return defineOperation({
    ...options,
    family: options.id.split('.')[0]!,
    behavior: 'command',
    output: acknowledgementSchema,
    invalidates,
    idempotency,
    correlation: (input) =>
      input &&
      typeof input === 'object' &&
      'requestId' in input &&
      typeof input.requestId === 'string'
        ? { requestId: input.requestId }
        : undefined,
  });
}

export function pagedRead<Input extends z.ZodType, Entry extends z.ZodType>(
  options: ReadOptions<Input>,
  entry: Entry,
) {
  return defineOperation({
    ...options,
    family: options.id.split('.')[0]!,
    behavior: 'read',
    output: operationalPage.extend({ entries: z.array(entry) }),
  });
}

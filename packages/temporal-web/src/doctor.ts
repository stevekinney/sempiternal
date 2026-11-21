import { z } from 'zod';
import { defineOperation } from './operation.js';
import type { ConnectionContext, ResourceReference } from './references.js';
import { namespaceSchema } from './references.js';

export const doctorCheckSchema = z.strictObject({
  status: z.enum(['pass', 'fail', 'skip']),
  message: z.string().min(1).max(512),
  code: z.string().min(1).max(64).optional(),
});

export const doctorOutputSchema = z.strictObject({
  ok: z.boolean(),
  checks: z.strictObject({
    connectivity: doctorCheckSchema,
    tls: doctorCheckSchema,
    auth: doctorCheckSchema,
    namespace: doctorCheckSchema,
    codec: doctorCheckSchema,
  }),
});

export type DoctorCheck = z.infer<typeof doctorCheckSchema>;
export type DoctorOutput = z.infer<typeof doctorOutputSchema>;
/** Result returned by a host-backed doctor operation. */
export type DoctorReport = DoctorOutput;
export type DoctorInput = { namespace: string };

function connectionReference(
  { namespace }: DoctorInput,
  context: ConnectionContext,
): ResourceReference {
  return { kind: 'namespace', connectionId: context.connectionId, namespace };
}

/** Read-only diagnostics for the connection represented by the request scope. */
export const doctorOperation = defineOperation({
  id: 'connection.doctor',
  family: 'connection',
  behavior: 'read',
  input: z.strictObject({ namespace: namespaceSchema }),
  output: doctorOutputSchema,
  reference: connectionReference,
});

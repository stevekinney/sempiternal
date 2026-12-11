import { z } from 'zod';
import { identifierSchema, workflowExecutionSchema } from './references.js';
import { wireRecordSchema } from './wire.js';

/** Encoded history and provenance captured for a specific Workflow Run. */
export const encodedHistorySchema = z.strictObject({
  version: z.literal(1),
  mode: z.literal('encoded'),
  execution: workflowExecutionSchema,
  source: z.enum(['history', 'archival']).optional(),
  observedAt: z.number().optional(),
  metadata: z.strictObject({
    workflowBundle: identifierSchema,
    dataConverter: identifierSchema,
    sdkVersion: identifierSchema,
  }),
  history: z.strictObject({ events: z.array(wireRecordSchema).min(1) }),
});

export type EncodedHistory = z.infer<typeof encodedHistorySchema>;

const replayTarget = z.strictObject({
  name: z.string().min(1),
  execution: workflowExecutionSchema,
  metadata: encodedHistorySchema.shape.metadata,
});

/** Parse a batch replay report from a CLI or an application-owned replay service. */
export const replayReportSchema = z.strictObject({
  version: z.literal(1),
  corpusSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  results: z.array(
    z.discriminatedUnion('status', [
      replayTarget.extend({ status: z.literal('passed') }),
      replayTarget.extend({
        status: z.enum(['nondeterministic', 'replay-error']),
        message: z.string(),
      }),
      z.strictObject({
        name: z.string().min(1),
        status: z.literal('invalid-history'),
        message: z.string(),
      }),
    ]),
  ),
});

export type ReplayReport = z.infer<typeof replayReportSchema>;

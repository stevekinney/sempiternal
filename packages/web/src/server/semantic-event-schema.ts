/* Corvidae Backchannel semantic event schema, version 1.
 * Source: stevekinney/corvidae@335eb7b41a70fa7400a8ea5750c8e5389d8de419.
 * MIT License
 *
 * Copyright (c) 2024–2026 Steve Kinney
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { z } from 'zod';

const opaqueIdSchema = z.string().min(1).max(2048);
const labelSchema = z.string().min(1).max(128);
const countSchema = z.int().nonnegative();

const sessionSchema = z.strictObject({
  kind: z.literal('session'),
  scope: opaqueIdSchema,
  id: opaqueIdSchema,
});

const agentRunSchema = z.strictObject({
  kind: z.literal('agent-run'),
  scope: opaqueIdSchema,
  id: opaqueIdSchema,
});

const temporalExecutionSchema = z.strictObject({
  kind: z.literal('execution'),
  engine: z.literal('temporal'),
  reference: z.strictObject({
    kind: z.literal('workflow-execution'),
    connectionId: opaqueIdSchema,
    namespace: z.string().min(1).max(255),
    workflowId: opaqueIdSchema,
    runId: z.uuid(),
  }),
});

const targetSchema = z.discriminatedUnion('kind', [
  agentRunSchema,
  temporalExecutionSchema,
]);
const operationSchema = z.strictObject({
  kind: z.literal('operation'),
  scope: opaqueIdSchema,
  id: opaqueIdSchema,
  name: labelSchema,
  target: targetSchema,
});

const attemptSchema = z.strictObject({
  kind: z.literal('attempt'),
  scope: opaqueIdSchema,
  id: opaqueIdSchema,
  execution: temporalExecutionSchema,
});

const parentSchema = z.discriminatedUnion('relation', [
  z.strictObject({
    relation: z.literal('agent-child'),
    reference: agentRunSchema,
  }),
  z.strictObject({
    relation: z.literal('workflow-child'),
    reference: temporalExecutionSchema,
  }),
]);

/**
 * Application context is optional. Native producers can attach an exact execution from the SDK.
 * A product Run alone also identifies a valid observation while its engine mapping is unavailable.
 */
const identitySchema = z
  .strictObject({
    session: sessionSchema.optional(),
    run: agentRunSchema.optional(),
    execution: temporalExecutionSchema.optional(),
    operation: operationSchema.optional(),
    attempt: attemptSchema.optional(),
    parent: parentSchema.optional(),
  })
  .superRefine(({ run, execution, attempt }, context) => {
    if (!run && !execution) {
      context.addIssue({
        code: 'custom',
        message: 'Provide an agent Run or exact execution.',
      });
    }
    if (!attempt) return;
    const target = attempt.execution.reference;
    const actual = execution?.reference;
    if (
      !actual ||
      actual.connectionId !== target.connectionId ||
      actual.namespace !== target.namespace ||
      actual.workflowId !== target.workflowId ||
      actual.runId !== target.runId
    ) {
      context.addIssue({
        code: 'custom',
        path: ['attempt', 'execution'],
        message:
          'An attempt must refer to the same exact execution as the observation.',
      });
    }
  });

const standardOutcomes = ['started', 'succeeded', 'failed'] as const;
const modelOutcomeSchema = z.enum(standardOutcomes);
const toolOutcomeSchema = z.enum([
  ...standardOutcomes,
  'denied',
  'canceled',
  'paused',
]);
const eventFields = {
  version: z.literal(1),
  eventId: opaqueIdSchema,
  streamId: opaqueIdSchema,
  observationId: opaqueIdSchema,
  sequence: z.int().positive(),
  observedAt: z.iso.datetime(),
  phase: z.enum(['provisional', 'committed']),
  identity: identitySchema,
};

/** A versioned, metadata-only event contract. Unknown fields are rejected at every level. */
export const SemanticEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...eventFields,
    kind: z.literal('model'),
    observation: z.strictObject({
      provider: labelSchema,
      model: labelSchema,
      outcome: modelOutcomeSchema,
      inputTokens: countSchema.optional(),
      outputTokens: countSchema.optional(),
    }),
  }),
  z.strictObject({
    ...eventFields,
    kind: z.literal('tool'),
    observation: z.strictObject({
      name: labelSchema,
      outcome: toolOutcomeSchema,
    }),
  }),
  z.strictObject({
    ...eventFields,
    kind: z.literal('approval'),
    observation: z.strictObject({
      approvalId: opaqueIdSchema,
      decision: z.enum([
        'requested',
        'approved',
        'denied',
        'rejected',
        'expired',
        'canceled',
        'revoked',
        'superseded',
      ]),
    }),
  }),
  z.strictObject({
    ...eventFields,
    kind: z.literal('artifact'),
    observation: z.strictObject({
      artifactId: opaqueIdSchema,
      mediaType: labelSchema.optional(),
      byteLength: countSchema.optional(),
    }),
  }),
]);

export type SemanticEvent = z.infer<typeof SemanticEventSchema>;

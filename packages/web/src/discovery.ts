import { z } from 'zod';
import { defineOperation } from './operation.js';
import type { OperationDescriptor } from './operation.js';
import { namespaceSchema } from './references.js';
import { capabilitySchema } from './protocol.js';
import { wireRecordSchema, wireValueSchema } from './wire.js';

export function operationJsonSchema(schema: z.ZodType, io: 'input' | 'output') {
  return z.toJSONSchema(schema, {
    io,
    // The MCP SDK's default Ajv validator uses draft-07 tuple syntax.
    target: 'draft-07',
    override({ jsonSchema }) {
      if (jsonSchema.format === 'base64') delete jsonSchema.format;
    },
  });
}

/** Describe installed contracts using the same JSON Schemas as CLI and MCP discovery. */
export function describeOperationSchemas(
  operations: readonly {
    descriptor: OperationDescriptor;
    input: z.ZodType;
    output: z.ZodType;
  }[],
) {
  return operations.map(({ descriptor, input, output }) => ({
    descriptor,
    inputSchema: operationJsonSchema(input, 'input'),
    outputSchema: operationJsonSchema(output, 'output'),
  }));
}

/** Read the installed operation schemas for an authorized operator scope. */
export const schemaOperation = defineOperation({
  id: 'connection.schema',
  family: 'connection',
  behavior: 'read',
  input: z.strictObject({ namespace: namespaceSchema }),
  output: z.array(
    z.strictObject({
      descriptor: wireRecordSchema,
      inputSchema: wireRecordSchema,
      outputSchema: wireRecordSchema,
    }),
  ),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    namespace,
    connectionId,
  }),
});

const capabilityInput = z.strictObject({
  operation: z.string().min(1).max(128),
  input: wireValueSchema,
});

const capabilityEntry = z.strictObject({
  operation: z.string(),
  installation: z.enum([
    'installed',
    'host-configuration-required',
    'unknown-operation',
  ]),
  authorization: z.enum([
    'allowed',
    'forbidden',
    'unauthenticated',
    'invalid-input',
    'unknown',
    'not-applicable',
  ]),
  capability: capabilitySchema.optional(),
  serverSupport: z
    .strictObject({
      state: z.enum(['advertised', 'not-advertised']),
      source: z.literal('temporal-system-info'),
      serverVersion: z.string(),
    })
    .optional(),
  dispatch: z.enum(['direct', 'review-plan-required']).optional(),
});

/** Check installation, scope, and capability for up to twenty proposed calls without dispatch. */
export const operationCapabilitiesOperation = defineOperation({
  id: 'connection.capabilities',
  family: 'connection',
  behavior: 'read',
  input: z.strictObject({
    namespace: namespaceSchema,
    checks: z.array(capabilityInput).min(1).max(20),
  }),
  output: z.strictObject({
    observedAt: z.number().int().nonnegative(),
    checks: z.array(capabilityEntry).max(20),
  }),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    namespace,
    connectionId,
  }),
});

/** Capability evidence for one proposed operation invocation. */
export type OperationCapability = z.output<typeof capabilityEntry>;

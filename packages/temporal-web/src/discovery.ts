import { z } from 'zod';
import { defineOperation } from './operation.js';
import type { OperationDescriptor } from './operation.js';
import { namespaceSchema } from './references.js';
import { wireRecordSchema } from './wire.js';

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

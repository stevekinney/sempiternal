import { z } from 'zod';
import { defineOperation } from './operation.js';
import { identifierSchema, namespaceSchema } from './references.js';
import { wireRecordSchema } from './wire.js';
import type { WorkflowMessageContract } from './message-contracts.js';

const metadata = z.strictObject({
  version: z.literal(1),
  revision: identifierSchema,
  source: identifierSchema,
});
const messageMetadata = z.strictObject({
  name: identifierSchema,
  description: z.string().max(4096).optional(),
  inputSchema: wireRecordSchema,
});
const workflowMetadata = z.strictObject({
  namespace: namespaceSchema,
  taskQueues: z.array(identifierSchema).min(1).max(100),
  workflowType: identifierSchema,
  protocolVersion: identifierSchema,
  description: z.string().max(4096).optional(),
});
const declaration = workflowMetadata.extend({
  startSchema: wireRecordSchema,
  resultSchema: wireRecordSchema.optional(),
  messages: z.array(
    z.discriminatedUnion('kind', [
      messageMetadata.extend({ kind: z.literal('signal') }),
      messageMetadata.extend({
        kind: z.enum(['query', 'update']),
        outputSchema: wireRecordSchema,
      }),
    ]),
  ),
});

/** Scope application discovery to a namespace and report project-declared schemas. */
export const applicationManifestOperation = defineOperation({
  id: 'application.describe',
  family: 'application',
  behavior: 'read',
  input: z.strictObject({ namespace: namespaceSchema }),
  output: metadata.extend({
    provenance: z.literal('project-declared'),
    workflows: z.array(declaration),
  }),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    connectionId,
    namespace,
  }),
});

export type ApplicationManifestDescription = z.output<
  typeof applicationManifestOperation.output
>;
export type ApplicationManifest = z.input<typeof metadata> & {
  workflows: readonly {
    namespace: string;
    taskQueues: readonly string[];
    description?: string;
    start: z.ZodType<readonly unknown[]>;
    result?: z.ZodType;
    contract: {
      workflowType: string;
      protocolVersion: string;
      messages: Readonly<
        Record<string, WorkflowMessageContract<z.ZodType, z.ZodType>>
      >;
    };
  }[];
};

/** Declare project-owned Workflow schemas while retaining the inferred Zod types. */
export function defineApplicationManifest<
  const Manifest extends ApplicationManifest,
>(manifest: Manifest): Manifest {
  return manifest;
}

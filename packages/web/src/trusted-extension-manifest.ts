import { z } from 'zod';
import { defineOperation } from './operation.js';
import { identifierSchema, namespaceSchema } from './references.js';

/** Identify the exact set of operations provided by a trusted operator module. */
export const trustedExtensionManifestSchema = z.strictObject({
  version: z.literal(1),
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .max(64),
  namespace: namespaceSchema,
  revision: identifierSchema,
  operationIds: z
    .array(identifierSchema)
    .min(1)
    .max(32)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Extension operation IDs must be unique.',
    ),
});
export type TrustedExtensionManifest = z.output<
  typeof trustedExtensionManifestSchema
>;

/** Discover the trusted extensions installed for one namespace. */
export const extensionListOperation = defineOperation({
  id: 'extension.list',
  family: 'extension',
  behavior: 'read',
  input: z.strictObject({ namespace: namespaceSchema }),
  output: z.strictObject({
    extensions: z.array(trustedExtensionManifestSchema),
  }),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    connectionId,
    namespace,
  }),
});

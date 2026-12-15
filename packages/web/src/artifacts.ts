import { z } from 'zod';
import { historyCompareOperation } from './history-comparison.js';
import { defineOperation } from './operation.js';
import { namespaceReference } from './operations/shared.js';
import {
  identifierSchema,
  namespaceSchema,
  runIdSchema,
} from './references.js';
import { base64Schema } from './wire.js';

export const maximumArtifactBytes = 32 * 1024 * 1024;
export const artifactChunkBytes = 64 * 1024;
const chunk = base64Schema.max(4 * Math.ceil(artifactChunkBytes / 3));
const sizeBytes = z.int().positive().max(maximumArtifactBytes);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const kind = z.enum(['incident', 'replay-corpus']);
const artifactId = z.uuidv4();
const namespace = {
  namespace: namespaceSchema.refine((value) => value.isWellFormed()),
};
const target = { ...namespace, artifactId };
const offset = z.int().min(0).max(maximumArtifactBytes);
const limit = z.int().positive().max(artifactChunkBytes);
const declaration = { kind, sizeBytes, sha256 };
// A run an artifact names, so a run view can list the artifacts that belong to it. Both are optional
// so that artifacts begun without a run, and manifests written before this field, stay valid.
const runReference = {
  workflowId: identifierSchema.optional(),
  runId: runIdSchema.optional(),
};

export const artifactDescriptorSchema = z.strictObject({
  ...target,
  ...declaration,
  ...runReference,
  connectionId: identifierSchema,
  mediaType: z.literal('application/json'),
  encoding: z.literal('utf-8'),
  createdAt: z.int().nonnegative(),
  expiresAt: z.int().nonnegative(),
  resourceUri: z.string().startsWith('temporal-artifact:'),
});

/** A finalized, checked artifact in an authorized host store. */
export type ArtifactDescriptor = z.output<typeof artifactDescriptorSchema>;

const progress = z.strictObject({
  artifactId,
  receivedBytes: offset,
  sizeBytes,
  expiresAt: z.int().nonnegative(),
});

/** Transfer captures or corpora in bounded chunks through an opt-in host store. */
export const artifactOperations = {
  begin: defineOperation({
    id: 'artifact.begin',
    family: 'artifact',
    behavior: 'command',
    input: z.strictObject({ ...namespace, ...declaration, ...runReference }),
    output: progress,
    reference: namespaceReference,
  }),
  append: defineOperation({
    id: 'artifact.append',
    family: 'artifact',
    behavior: 'command',
    idempotency: 'operation-specific',
    input: z.strictObject({ ...target, offset, data: chunk.min(1) }),
    output: progress,
    reference: namespaceReference,
    correlation: ({ artifactId }) => ({ artifactId }),
  }),
  finalize: defineOperation({
    id: 'artifact.finalize',
    family: 'artifact',
    behavior: 'command',
    idempotency: 'operation-specific',
    input: z.strictObject(target),
    output: artifactDescriptorSchema,
    reference: namespaceReference,
    correlation: ({ artifactId }) => ({ artifactId }),
  }),
  list: defineOperation({
    id: 'artifact.list',
    family: 'artifact',
    behavior: 'read',
    input: z.strictObject({ ...namespace, ...runReference }),
    output: z.strictObject({
      artifacts: z.array(artifactDescriptorSchema).max(64),
    }),
    reference: namespaceReference,
  }),
  read: defineOperation({
    id: 'artifact.read',
    family: 'artifact',
    behavior: 'read',
    input: z.strictObject({
      ...target,
      offset: offset.default(0),
      limit: limit.default(artifactChunkBytes),
    }),
    output: z.strictObject({
      artifact: artifactDescriptorSchema,
      data: chunk,
      offset,
      nextOffset: offset.optional(),
    }),
    reference: namespaceReference,
  }),
  discard: defineOperation({
    id: 'artifact.discard',
    family: 'artifact',
    behavior: 'command',
    idempotency: 'operation-specific',
    input: z.strictObject(target),
    output: z.strictObject({ discarded: z.boolean() }),
    reference: namespaceReference,
    correlation: ({ artifactId }) => ({ artifactId }),
  }),
  compareIncidents: defineOperation({
    id: 'artifact.compare-incidents',
    family: 'artifact',
    behavior: 'read',
    input: z.strictObject({
      ...namespace,
      leftArtifactId: artifactId,
      rightArtifactId: artifactId,
    }),
    output: historyCompareOperation.output,
    reference: namespaceReference,
  }),
};

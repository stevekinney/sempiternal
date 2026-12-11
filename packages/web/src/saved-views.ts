import { z } from 'zod';
import { checksumArtifact } from './artifact-checksum.js';
import { defineOperation } from './operation.js';
import {
  namespaceSchema,
  queryPresetSchema,
  workflowExecutionSchema,
} from './references.js';
import { errorCodeSchema } from './protocol.js';
import type { ConnectionContext } from './references.js';
import { pageInput, workflowOperations } from './workflow.js';

const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
/** A named, portable Workflow diagnostic query. */
export const savedViewSchema = z.strictObject({
  name,
  preset: queryPresetSchema,
  sinceSeconds: z
    .number()
    .int()
    .min(1)
    .max(365 * 24 * 3600)
    .optional(),
});
export type SavedView = z.output<typeof savedViewSchema>;
const maximumPortableViews = 100;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const savedViewBundleBodySchema = z
  .strictObject({
    version: z.literal(1),
    mode: z.literal('saved-views'),
    project: name,
    sourceNamespace: namespaceSchema,
    views: z.array(savedViewSchema).min(1).max(maximumPortableViews),
  })
  .refine(
    ({ sourceNamespace, views }) =>
      new Set(views.map(({ name }) => name)).size === views.length &&
      views.every((view) => view.preset.criteria.namespace === sourceNamespace),
    'Each view must have a unique name and belong to the source namespace.',
  )
  .refine(
    (bundle) =>
      new TextEncoder().encode(JSON.stringify(bundle)).byteLength <= 512 * 1024,
    'A portable view bundle may occupy at most 512 KiB.',
  );
/** A checksummed, namespace-remappable collection of saved Workflow views. */
export const savedViewBundleSchema = savedViewBundleBodySchema.safeExtend({
  sha256: digest,
});
export type SavedViewBundle = z.output<typeof savedViewBundleSchema>;

/** Seal a portable view bundle after validating its bounded contents. */
export async function sealSavedViewBundle(
  body: z.input<typeof savedViewBundleBodySchema>,
): Promise<SavedViewBundle> {
  const content = savedViewBundleBodySchema.parse(body);
  return { ...content, sha256: await checksumArtifact(content) };
}

/** Verify the checksum and scope-independent shape of a portable view bundle. */
export async function verifySavedViewBundle(
  value: unknown,
): Promise<SavedViewBundle> {
  const bundle = savedViewBundleSchema.parse(value);
  const { sha256, ...content } = bundle;
  if (sha256 !== (await checksumArtifact(content)))
    throw new Error('Saved view bundle checksum does not match its contents.');
  return bundle;
}

const enrichment = z.strictObject({
  max: z.number().int().min(0).max(20).default(0),
});
const enriched = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('observed'),
    execution: workflowExecutionSchema,
    description: workflowOperations.describe.output.omit({ observation: true }),
  }),
  z.strictObject({
    state: z.literal('unavailable'),
    execution: workflowExecutionSchema,
    code: errorCodeSchema,
  }),
]);
const target = z.strictObject({ namespace: namespaceSchema, name });
const reference = (
  { namespace }: { namespace: string },
  { connectionId }: ConnectionContext,
) => ({ kind: 'namespace' as const, namespace, connectionId });
const family = 'view';

/** Read, save, delete, and run saved Workflow diagnostic queries. */
export const savedViewOperations = {
  save: defineOperation({
    id: 'view.save',
    family,
    behavior: 'command',
    input: savedViewSchema,
    output: savedViewSchema,
    reference: ({ preset }, context) => reference(preset.criteria, context),
    invalidates: ['view.get', 'view.list'],
  }),
  get: defineOperation({
    id: 'view.get',
    family,
    behavior: 'read',
    input: target,
    output: savedViewSchema,
    reference,
  }),
  list: defineOperation({
    id: 'view.list',
    family,
    behavior: 'read',
    input: target.omit({ name: true }).extend({ after: name.optional() }),
    output: z.strictObject({ names: z.array(name), next: name.optional() }),
    reference,
  }),
  delete: defineOperation({
    id: 'view.delete',
    family,
    behavior: 'command',
    input: target,
    output: z.strictObject({ deleted: z.boolean() }),
    reference,
    invalidates: ['view.get', 'view.list'],
  }),
  export: defineOperation({
    id: 'view.export',
    family,
    behavior: 'read',
    input: z.strictObject({
      namespace: namespaceSchema,
      project: name,
      names: z
        .array(name)
        .min(1)
        .max(maximumPortableViews)
        .refine((names) => new Set(names).size === names.length)
        .optional(),
    }),
    output: savedViewBundleSchema,
    reference,
  }),
  import: defineOperation({
    id: 'view.import',
    family,
    behavior: 'command',
    input: z.strictObject({
      namespace: namespaceSchema,
      bundle: savedViewBundleSchema,
    }),
    output: z.strictObject({
      imported: z.array(name),
      skipped: z.array(name),
    }),
    reference,
    invalidates: ['view.get', 'view.list'],
  }),
  run: defineOperation({
    id: 'view.run',
    family,
    behavior: 'read',
    input: target
      .extend({
        ...pageInput,
        asOf: z.number().int().nonnegative().max(253402300799999).optional(),
        enrichment: enrichment.optional(),
      })
      .refine(
        ({ cursor, asOf }) => !cursor || asOf !== undefined,
        'Pass the original asOf with the continuation cursor.',
      ),
    output: workflowOperations.search.output.extend({
      view: savedViewSchema,
      effectiveQuery: z.string(),
      asOf: z.number(),
      enriched: z.array(enriched).max(20),
    }),
    reference,
  }),
};

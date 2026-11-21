import { z } from 'zod';
import { defineOperation } from './operation.js';
import { namespaceSchema, queryPresetSchema } from './references.js';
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
  run: defineOperation({
    id: 'view.run',
    family,
    behavior: 'read',
    input: target
      .extend({
        ...pageInput,
        asOf: z.number().int().nonnegative().max(253402300799999).optional(),
      })
      .refine(
        ({ cursor, asOf }) => !cursor || asOf !== undefined,
        'Pass the original asOf with the continuation cursor.',
      ),
    output: workflowOperations.search.output.extend({
      view: savedViewSchema,
      effectiveQuery: z.string(),
      asOf: z.number(),
    }),
    reference,
  }),
};

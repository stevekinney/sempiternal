import { z } from 'zod';
import {
  decimalSchema,
  payloadSchema,
  wireRecordSchema,
  type WireRecord,
} from './wire.js';
export const searchAttributeTypeSchema = z.enum([
  'text',
  'keyword',
  'integer',
  'double',
  'boolean',
  'datetime',
  'keyword-list',
]);
export const searchAttributeTypesSchema = z.record(
  z.string(),
  searchAttributeTypeSchema.or(z.literal('unknown')),
);

export const countSchema = z.strictObject({
  count: decimalSchema,
  observation: wireRecordSchema,
});
const group = z.strictObject({
  count: decimalSchema,
  groupValues: z.array(payloadSchema),
});
export const visibilityCountSchema = countSchema.extend({
  groups: z.array(group),
});

export function inspectVisibilityCount(observation: WireRecord) {
  return visibilityCountSchema.parse({
    count: observation.count ?? '0',
    groups: z
      .array(wireRecordSchema)
      .parse(observation.groups ?? [])
      .map((entry) => ({
        count: entry.count ?? '0',
        groupValues: entry.groupValues ?? [],
      })),
    observation,
  });
}

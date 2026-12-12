import { z } from 'zod';
import { inspectTime } from './execution-information.js';
import {
  decimalSchema,
  payloadSchema,
  preciseTimeSchema,
  wireRecordSchema,
  type WireValue,
} from './wire.js';

const target = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('worker'),
    namespace: z.string().min(1),
    taskQueue: z.string().min(1),
  }),
  z.strictObject({ type: z.literal('external'), url: z.string().min(1) }),
  z.strictObject({ type: z.literal('unknown'), observation: wireRecordSchema }),
]);

export const nexusEndpointSchema = z.strictObject({
  id: z.string().min(1),
  version: decimalSchema,
  name: z.string().min(1),
  description: payloadSchema.optional(),
  target,
  createdAt: preciseTimeSchema.optional(),
  modifiedAt: preciseTimeSchema.optional(),
  urlPrefix: z.string().optional(),
});

export function inspectNexusEndpoint(value: WireValue | undefined) {
  const raw = wireRecordSchema.parse(value);
  const spec = wireRecordSchema.parse(raw.spec);
  const routing = wireRecordSchema.parse(spec.target ?? {});
  if (routing.worker !== undefined && routing.external !== undefined)
    throw new Error('Nexus endpoint targets are mutually exclusive');
  return nexusEndpointSchema.parse({
    id: raw.id,
    version: raw.version,
    name: spec.name,
    description: spec.description,
    target:
      routing.worker !== undefined
        ? { ...wireRecordSchema.parse(routing.worker), type: 'worker' }
        : routing.external !== undefined
          ? { ...wireRecordSchema.parse(routing.external), type: 'external' }
          : { type: 'unknown', observation: routing },
    createdAt: inspectTime(raw.createdTime),
    modifiedAt: inspectTime(raw.lastModifiedTime),
    urlPrefix: raw.urlPrefix,
  });
}

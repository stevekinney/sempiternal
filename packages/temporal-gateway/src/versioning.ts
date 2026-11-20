import { z } from 'zod';
import { identifierSchema } from './references.js';
import { wireRecordSchema, type WireValue } from './wire.js';

const version = z.strictObject({
  deployment: identifierSchema,
  buildId: identifierSchema,
});

export const versioningOverrideSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  z.strictObject({ type: z.literal('auto-upgrade') }),
  z.strictObject({
    type: z.literal('existing-pin'),
    behavior: z.number().int(),
  }),
  z.strictObject({
    type: z.literal('pinned'),
    version,
    behavior: z.number().int(),
  }),
  z.strictObject({ type: z.literal('one-time'), version }),
  z.strictObject({ type: z.literal('unknown'), observation: wireRecordSchema }),
]);

export type VersioningOverride = z.infer<typeof versioningOverrideSchema>;

export function deploymentVersion(observation: WireValue | undefined) {
  const raw = wireRecordSchema.parse(observation);
  return version.parse({
    deployment: raw.deploymentName,
    buildId: raw.buildId,
  });
}

/** Read the protobuf oneof by member presence, including scalar default values. */
export function inspectVersioningOverride(
  value?: WireValue,
): VersioningOverride {
  if (value === undefined) return { type: 'none' };
  const observation = wireRecordSchema.parse(value);
  const { pinned, oneTime, autoUpgrade } = observation;
  if (
    [pinned, oneTime, autoUpgrade].filter((member) => member !== undefined)
      .length > 1
  )
    throw new Error('VersioningOverride contains conflicting override members');
  if (pinned !== undefined) {
    const raw = wireRecordSchema.parse(pinned);
    const behavior = z
      .number()
      .int()
      .parse(raw.behavior ?? 0);
    return raw.version === undefined
      ? { type: 'existing-pin', behavior }
      : { type: 'pinned', behavior, version: deploymentVersion(raw.version) };
  }
  if (oneTime !== undefined)
    return {
      type: 'one-time',
      version: deploymentVersion(
        wireRecordSchema.parse(oneTime).targetDeploymentVersion,
      ),
    };
  if (autoUpgrade !== undefined) {
    z.literal(true).parse(autoUpgrade);
    return { type: 'auto-upgrade' };
  }
  return { type: 'unknown', observation };
}

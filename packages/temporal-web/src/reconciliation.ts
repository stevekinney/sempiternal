import { z } from 'zod';
import { checksumArtifact } from './artifact-checksum.js';
import { defineOperation } from './operation.js';
import { identifierSchema, resourceReferenceSchema } from './references.js';
import type { ConnectionContext, ResourceReference } from './references.js';
import { acknowledgementSchema } from './workflow.js';
import { payloadSchema, wireValueSchema, type WireValue } from './wire.js';

const fieldName = z.string().min(1).max(128);
const values = z.record(fieldName, wireValueSchema);
const resourceType = z.enum([
  'schedule',
  'namespace',
  'search-attributes',
  'nexus-endpoint',
  'worker-deployment',
]);
const nexusFields = ['description'] as const;

const schedule = z.strictObject({
  type: z.literal('schedule'),
  namespace: identifierSchema,
  scheduleId: identifierSchema,
  set: z.strictObject({
    paused: z.boolean(),
    notes: z.string().min(1).max(4096),
  }),
  clear: z.tuple([]),
});
const namespace = z.strictObject({
  type: z.literal('namespace'),
  namespace: identifierSchema,
  set: z.strictObject({
    description: z.string().min(1).max(4096).optional(),
  }),
  clear: z.tuple([]),
});
const searchAttributes = z.strictObject({
  type: z.literal('search-attributes'),
  namespace: identifierSchema,
  set: z.record(
    fieldName,
    z.enum([
      'text',
      'keyword',
      'integer',
      'double',
      'boolean',
      'datetime',
      'keyword-list',
    ]),
  ),
  clear: z.array(fieldName).max(128),
});
const nexusEndpoint = z.strictObject({
  type: z.literal('nexus-endpoint'),
  endpointId: identifierSchema,
  set: z.strictObject({
    targetNamespace: identifierSchema.optional(),
    taskQueue: identifierSchema.optional(),
    description: payloadSchema.optional(),
  }),
  clear: z.array(z.enum(nexusFields)).max(128),
});
const workerDeployment = z.strictObject({
  type: z.literal('worker-deployment'),
  namespace: identifierSchema,
  deployment: identifierSchema,
  set: z.strictObject({
    manager: identifierSchema.optional(),
  }),
  clear: z.array(z.literal('manager')).max(128),
});

/** Declarative changes. Omitted fields are retained; only `clear` removes values. */
export const reconciliationDesiredSchema = z
  .discriminatedUnion('type', [
    schedule,
    namespace,
    searchAttributes,
    nexusEndpoint,
    workerDeployment,
  ])
  .refine((desired) => {
    const names = Object.keys(desired.set);
    return (
      new Set(desired.clear).size === desired.clear.length &&
      desired.clear.every((field) => !names.includes(field)) &&
      (desired.type !== 'search-attributes' ||
        !names.length ||
        !desired.clear.length)
    );
  }, 'Set and clear must be disjoint. Use separate plans to add and remove Search Attributes.');
export type ReconciliationDesired = z.output<
  typeof reconciliationDesiredSchema
>;

export const reconciliationObservationSchema = z.strictObject({
  type: resourceType,
  identity: z.record(fieldName, identifierSchema),
  values,
  version: z.string().min(1).optional(),
  resource: resourceReferenceSchema,
});
export type ReconciliationObservation = z.output<
  typeof reconciliationObservationSchema
>;

const changeSchema = z.strictObject({
  type: z.enum(['create', 'update', 'noop']),
  resource: resourceReferenceSchema,
  before: values,
  after: values,
  version: z.string().min(1).optional(),
});

const planContentSchema = z.strictObject({
  version: z.literal(1),
  connectionId: identifierSchema,
  desired: z.tuple([reconciliationDesiredSchema]),
  changes: z.tuple([changeSchema]),
  preparedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
});
export const reconciliationPlanSchema = planContentSchema.extend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ReconciliationPlan = z.output<typeof reconciliationPlanSchema>;
export const reconciliationLifetime = 5 * 60 * 1000;

function reference(
  desired: ReconciliationDesired,
  { connectionId }: ConnectionContext,
): ResourceReference {
  if (desired.type === 'nexus-endpoint')
    return {
      kind: 'nexus-endpoint',
      connectionId,
      endpointId: desired.endpointId,
    };
  return { kind: 'namespace', connectionId, namespace: desired.namespace };
}

export const reconciliationOperations = {
  prepare: defineOperation({
    id: 'reconciliation.prepare',
    family: 'reconciliation',
    behavior: 'read',
    input: z.strictObject({
      desired: z.tuple([reconciliationDesiredSchema]),
    }),
    output: reconciliationPlanSchema,
    reference: ({ desired }, context) => reference(desired[0], context),
  }),
  apply: defineOperation({
    id: 'reconciliation.apply',
    family: 'reconciliation',
    behavior: 'command',
    input: z.strictObject({
      plan: reconciliationPlanSchema,
      confirm: reconciliationPlanSchema.shape.digest,
    }),
    output: acknowledgementSchema,
    reference: ({ plan }, context) => reference(plan.desired[0], context),
  }),
};

function desiredValues(desired: ReconciliationDesired) {
  const result: Record<string, WireValue> = { ...desired.set };
  for (const field of desired.clear) delete result[field];
  return result;
}

/** Compute a non-pruning diff. A field changes only when explicitly set or cleared. */
export function reconcileObservation(
  desired: ReconciliationDesired,
  observation: ReconciliationObservation | undefined,
): Omit<z.output<typeof changeSchema>, 'resource'> & {
  resource: ReconciliationObservation['resource'];
} {
  const target = desiredValues(desired);
  const before = observation?.values ?? {};
  const after = { ...before, ...target };
  const set = desired.set as Record<string, WireValue>;
  const changed = new Set([...desired.clear, ...Object.keys(set)]);
  for (const field of desired.clear) delete after[field];
  const equal = [...changed].every(
    (field) => JSON.stringify(before[field]) === JSON.stringify(after[field]),
  );
  return {
    type: equal ? 'noop' : observation ? 'update' : 'create',
    resource: observation?.resource ?? {
      kind: 'connection',
      connectionId: 'unresolved',
    },
    before,
    after,
    ...(observation?.version ? { version: observation.version } : {}),
  };
}

export async function sealReconciliationPlan(
  value: z.input<typeof planContentSchema>,
): Promise<ReconciliationPlan> {
  const parsed = planContentSchema.parse(value);
  return { ...parsed, digest: await checksumArtifact(parsed) };
}

export async function verifyReconciliationPlan(
  value: unknown,
): Promise<ReconciliationPlan> {
  const plan = reconciliationPlanSchema.parse(value);
  const { digest, ...content } = plan;
  if (digest !== (await checksumArtifact(content)))
    throw new Error('Reconciliation plan digest does not match its contents.');
  return plan;
}

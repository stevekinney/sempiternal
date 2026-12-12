import { z } from 'zod';
import {
  base64Schema,
  decimalSchema,
  payloadSchema,
  wireRecordSchema,
} from './wire.js';
import type { WireRecord } from './wire.js';

const namespace = z.string().optional();
const runId = z.string().optional();
const workflowId = z.string().optional();
const eventType = z.number().int().optional();
const eventReference = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('event'),
    eventId: decimalSchema.optional(),
    eventType,
  }),
  z.strictObject({
    type: z.literal('request'),
    requestId: z.string().optional(),
    eventType,
  }),
  z.strictObject({ type: z.literal('unspecified') }),
]);

/** Validate a tagged link and the optional reference within a Workflow event target. */
export const temporalLinkSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('workflow-event'),
    namespace,
    workflowId,
    runId,
    reference: eventReference,
  }),
  z.strictObject({
    type: z.literal('workflow'),
    namespace,
    workflowId,
    runId,
    reason: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal('batch-job'),
    jobId: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal('activity'),
    namespace,
    runId,
    activityId: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal('nexus-operation'),
    namespace,
    runId,
    operationId: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal('callback'),
    namespace,
    execution: wireRecordSchema.optional(),
    componentPath: z.array(z.string()).optional(),
    requestId: z.string().optional(),
  }),
  z.strictObject({ type: z.literal('unknown'), observation: wireRecordSchema }),
]);

/** A link target with its recorded identifiers and reference kind. */
export type TemporalLink = z.infer<typeof temporalLinkSchema>;

const linkTypes = {
  workflowEvent: 'workflow-event',
  workflow: 'workflow',
  batchJob: 'batch-job',
  activity: 'activity',
  nexusOperation: 'nexus-operation',
  callback: 'callback',
} as const;

/** Inspect a protobuf link without guessing identifiers or mutating the wire data. */
export function inspectTemporalLink(observation: WireRecord): TemporalLink {
  const members = Object.entries(linkTypes).filter(
    ([field]) => observation[field] != null,
  );
  if (members.length > 1) throw new Error('Link has multiple target variants');
  const member = members[0];
  if (!member) return { type: 'unknown', observation };
  const [field, type] = member;
  const target = wireRecordSchema.parse(observation[field]);
  if (type !== 'workflow-event')
    return temporalLinkSchema.parse({ ...target, type });

  const { eventRef, requestIdRef, ...identity } = target;
  if (eventRef != null && requestIdRef != null)
    throw new Error('Workflow event link has multiple reference variants');
  const reference =
    eventRef != null
      ? { ...wireRecordSchema.parse(eventRef), type: 'event' }
      : requestIdRef != null
        ? { ...wireRecordSchema.parse(requestIdRef), type: 'request' }
        : { type: 'unspecified' };
  return temporalLinkSchema.parse({ ...identity, type, reference });
}

const links = z.array(temporalLinkSchema);

/** Validate the recorded callback destination and links. */
export const temporalCallbackSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('nexus'),
    url: z.string().optional(),
    header: z.record(z.string(), z.string()).optional(),
    links,
  }),
  z.strictObject({
    type: z.literal('internal'),
    data: base64Schema.optional(),
    links,
  }),
  z.strictObject({
    type: z.literal('nexus-handler'),
    taskQueueName: z.string().optional(),
    service: z.string().optional(),
    operation: z.string().optional(),
    sourceContext: payloadSchema.optional(),
    links,
  }),
  z.strictObject({
    type: z.literal('unknown'),
    observation: wireRecordSchema,
    links,
  }),
]);

/** A recorded completion callback with a single destination variant. */
export type TemporalCallback = z.infer<typeof temporalCallbackSchema>;

const callbackTypes = {
  nexus: 'nexus',
  internal: 'internal',
  nexusHandler: 'nexus-handler',
} as const;

/** Inspect a callback and its links without interpreting its data or delivering it. */
export function inspectTemporalCallback(
  observation: WireRecord,
): TemporalCallback {
  const members = Object.entries(callbackTypes).filter(
    ([field]) => observation[field] != null,
  );
  if (members.length > 1)
    throw new Error('Callback has multiple destination variants');
  const member = members[0];
  const relatedLinks = z
    .array(wireRecordSchema)
    .parse(observation.links ?? [])
    .map(inspectTemporalLink);
  if (!member) return { type: 'unknown', observation, links: relatedLinks };
  const [field, type] = member;
  return temporalCallbackSchema.parse({
    ...wireRecordSchema.parse(observation[field]),
    type,
    links: relatedLinks,
  });
}

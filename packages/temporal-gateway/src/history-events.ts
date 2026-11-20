import { z } from 'zod';
import { historyEventDefinitions } from './history-event-definitions.js';
import { decimalSchema, eventIdSchema, wireRecordSchema } from './wire.js';
import type { WireRecord } from './wire.js';

export const historyEventHeaderSchema = z.strictObject({
  eventId: eventIdSchema,
  eventType: z.number().int().optional(),
  eventTime: z
    .strictObject({
      seconds: decimalSchema.optional(),
      nanos: z.number().int().optional(),
    })
    .optional(),
});

const isAttributeField = (field: string) => field.endsWith('EventAttributes');
const eventBody = historyEventHeaderSchema.extend({
  metadata: wireRecordSchema.refine(
    (fields) =>
      Object.keys(fields).every(
        (field) =>
          !isAttributeField(field) &&
          !Object.hasOwn(historyEventHeaderSchema.shape, field),
      ),
    'Event headers and attribute slots belong outside metadata.',
  ),
});

type EventType = keyof typeof historyEventDefinitions;
type Definition<Type extends EventType> =
  (typeof historyEventDefinitions)[Type];
type KnownHistoryEvent = {
  [Type in EventType]: {
    type: Type;
    eventType: Definition<Type>[0];
    attributes: z.output<Definition<Type>[2]>;
  };
}[EventType];

/** A History event with the attribute shape selected by its discriminant. */
export type HistoryEvent = z.output<typeof eventBody> &
  (KnownHistoryEvent | { type: 'unknown'; attributes: null });

const closeEventTypes = new Set<HistoryEvent['type']>([
  'workflow-execution-completed',
  'workflow-execution-failed',
  'workflow-execution-timed-out',
  'workflow-execution-canceled',
  'workflow-execution-terminated',
  'workflow-execution-continued-as-new',
]);

export function isHistoryClose(event: HistoryEvent | undefined) {
  return event !== undefined && closeEventTypes.has(event.type);
}

const variants = Object.entries(historyEventDefinitions);
const byNumber = new Map<number, { type: string; field: string }>(
  variants.map(([type, [number, field]]) => [number, { type, field }]),
);
const unknownEvent = eventBody.extend({
  type: z.literal('unknown'),
  eventType: z
    .number()
    .int()
    .optional()
    .refine(
      (number) => number === undefined || !byNumber.has(number),
      'A known event code requires its corresponding attribute variant.',
    ),
  attributes: z.null(),
});

/** Validate the attribute shape and code for each concrete History event. */
export const historyEventSchema = z
  .discriminatedUnion('type', [
    unknownEvent,
    ...variants.map(([type, [eventType, , attributes]]) =>
      eventBody.extend({
        type: z.literal(type),
        eventType: z.literal(eventType),
        attributes,
      }),
    ),
  ])
  .superRefine((value, context) => {
    const event = value as HistoryEvent;
    if (
      event.type === 'workflow-execution-started' &&
      event.attributes.inheritedPinnedVersion !== undefined &&
      event.attributes.inheritedAutoUpgradeInfo !== undefined
    )
      context.addIssue({
        code: 'custom',
        path: ['attributes'],
        message:
          'Pinned and auto-upgrade Workflow inheritance are mutually exclusive.',
      });
  }) as z.ZodType<HistoryEvent, HistoryEvent>;

/** Lift a normalized protobuf event from its single matching oneof slot. */
export function inspectHistoryEvent(observation: WireRecord): HistoryEvent {
  const { eventId, eventType, eventTime, ...fields } = observation;
  const variant =
    typeof eventType === 'number' ? byNumber.get(eventType) : undefined;
  const slots = Object.keys(fields).filter(isAttributeField);
  if (variant) {
    if (slots.length !== 1 || slots[0] !== variant.field)
      throw new TypeError(`Invalid History attributes for ${variant.type}.`);
    const { [variant.field]: attributes, ...metadata } = fields;
    return historyEventSchema.parse({
      type: variant.type,
      eventId,
      eventType,
      eventTime,
      metadata,
      attributes,
    });
  }
  if (slots.length)
    throw new TypeError('An unknown History event has a known attribute slot.');
  return historyEventSchema.parse({
    type: 'unknown',
    eventId,
    eventType,
    eventTime,
    metadata: fields,
    attributes: null,
  });
}

/** Restore the protobuf JSON layout for SDK replay, preserving wire values. */
export function encodeHistoryEvent(event: HistoryEvent): WireRecord {
  return {
    ...event.metadata,
    eventId: event.eventId,
    ...(event.eventType === undefined ? {} : { eventType: event.eventType }),
    ...(event.eventTime === undefined ? {} : { eventTime: event.eventTime }),
    ...(event.type === 'unknown'
      ? {}
      : { [historyEventDefinitions[event.type][1]]: event.attributes }),
  };
}

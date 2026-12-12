import { Type } from 'protobufjs';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import { inspectHistoryEvent } from '../history-events.js';
import { preciseTimeSchema, wireRecordSchema } from '../wire.js';
import type { WireRecord, WireValue } from '../wire.js';

type ProtoEncoder<Message extends object> = {
  toObject(message: Message, options: Parameters<Type['toObject']>[1]): object;
};

function validateOneofs(type: Type, value: WireValue | undefined) {
  if (value == null || typeof value !== 'object' || Array.isArray(value))
    return;
  for (const group of type.oneofsArray) {
    if (group.oneof.filter((field) => value[field] != null).length > 1)
      throw new Error(
        `Conflicting protobuf variants for ${type.fullName}.${group.name}`,
      );
  }
  for (const field of type.fieldsArray) {
    const entry = value[field.name];
    if (entry == null || typeof entry !== 'object') continue;
    const nested = field.resolve().resolvedType;
    if (!(nested instanceof Type)) continue;
    if (Array.isArray(entry) || field.map) {
      for (const child of Object.values(entry)) validateOneofs(nested, child);
    } else {
      validateOneofs(nested, entry);
    }
  }
}

/** Convert a decoded protobuf message to the canonical inspection DTO. */
export function normalizeMessage<Message extends object>(
  type: ProtoEncoder<Message>,
  message: Message,
): WireRecord {
  const observation = wireRecordSchema.parse(
    type.toObject(message, {
      longs: String,
      bytes: String,
      enums: Number,
      json: true,
    }),
  );
  if (type instanceof Type) validateOneofs(type, observation);
  return observation;
}

export function time(value: unknown) {
  if (!value) return undefined;
  // Decoded protobuf timestamps may omit either default-valued scalar.
  return preciseTimeSchema.parse({ seconds: '0', nanos: 0, ...Object(value) });
}

export function normalizeHistoryEvent(
  value: temporal.api.history.v1.IHistoryEvent,
) {
  const schema = proto.temporal.api.history.v1.HistoryEvent;
  return inspectHistoryEvent(normalizeMessage(schema, schema.create(value)));
}

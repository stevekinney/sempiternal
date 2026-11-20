import type { Type } from 'protobufjs';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import { inspectHistoryEvent } from '../history-events.js';
import { preciseTimeSchema, wireRecordSchema } from '../wire.js';
import type { WireRecord } from '../wire.js';

type ProtoEncoder<Message extends object> = {
  toObject(message: Message, options: Parameters<Type['toObject']>[1]): object;
};

/** Convert a decoded protobuf message to the canonical inspection DTO. */
export function normalizeMessage<Message extends object>(
  type: ProtoEncoder<Message>,
  message: Message,
): WireRecord {
  return wireRecordSchema.parse(
    type.toObject(message, {
      longs: String,
      bytes: String,
      enums: Number,
      json: true,
    }),
  );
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

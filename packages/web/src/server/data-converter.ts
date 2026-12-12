import type { DataConverter, SerializationContext } from '@temporalio/common';
import {
  decode,
  encodeToPayloadsWithContext,
  loadDataConverter,
} from '@temporalio/common/internal/internal-non-workflow';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import { payloadSchema } from '../wire.js';
import type { MessageInput } from '../wire.js';
import { normalizeMessage } from './protobuf.js';

const { Payload } = proto.temporal.api.common.v1;

/** Serialize application values through the SDK once, or accept already encoded Payloads directly. */
export function createPayloadEncoder(converter?: DataConverter) {
  const loaded = loadDataConverter(converter);
  return async (input: MessageInput, context?: SerializationContext) =>
    input.encoding === 'wire'
      ? {
          payloads: input.payloads.map((payload) =>
            Payload.fromObject(payload),
          ),
        }
      : {
          payloads:
            (await encodeToPayloadsWithContext(
              loaded,
              context,
              input.values,
            )) ?? [],
        };
}

export function normalizePayload(payload: temporal.api.common.v1.IPayload) {
  return payloadSchema.parse(
    normalizeMessage(Payload, Payload.create(payload)),
  );
}

/** Decode the codec layer of inline payloads while preserving the original message. */
export function createServerPayloadDecoder(
  provenance: import('../codecs.js').CodecProvenance & {
    mode: 'server-converter';
  },
  converter: DataConverter,
  context?: SerializationContext,
): import('../codecs.js').PayloadDecoder {
  const loaded = loadDataConverter(converter);
  return {
    provenance,
    async decode(payloads, signal) {
      signal?.throwIfAborted();
      const decoded = await decode(
        loaded.payloadCodecs,
        payloads.map((payload) => Payload.fromObject(payload)),
        context,
      );
      signal?.throwIfAborted();
      return decoded.map(normalizePayload);
    },
  };
}

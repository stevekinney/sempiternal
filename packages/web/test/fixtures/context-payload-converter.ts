import { defaultPayloadConverter } from '@temporalio/common';
import type {
  Payload,
  PayloadConverter,
  SerializationContext,
} from '@temporalio/common';

/** A payload converter that refuses to decode without the owning Workflow's context. */
export const payloadConverter: PayloadConverter = {
  toPayload(value, context) {
    return defaultPayloadConverter.toPayload(value, context);
  },
  fromPayload<T>(payload: Payload, context?: SerializationContext): T {
    if (context?.type !== 'workflow' || !context.workflowId)
      throw new Error('Decoding needs the Workflow serialization context');
    return defaultPayloadConverter.fromPayload<T>(payload, context);
  },
};

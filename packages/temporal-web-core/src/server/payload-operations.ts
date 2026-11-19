import { payloadOperations } from '../codecs.js';
import type { PayloadDecoder, PayloadSource } from '../codecs.js';
import { TemporalOperationError } from '../protocol.js';
import type { WirePayload } from '../wire.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';

type Location = Omit<PayloadSource, 'payload'>;

type ConfiguredDecoder = PayloadDecoder & {
  download?(payload: WirePayload, signal?: AbortSignal): Promise<WirePayload>;
};

/** Call a host-selected decoder only after authorizing and resolving a recorded payload locator. */
export function createPayloadOperations(options: {
  resolve(
    location: Location,
    context: CallContext,
  ): Promise<WirePayload | undefined>;
  decoder(
    location: Location,
    context: CallContext,
  ): ConfiguredDecoder | undefined | Promise<ConfiguredDecoder | undefined>;
}) {
  return [payloadOperations.decode, payloadOperations.download].map(
    (operation) =>
      installOperation(operation, async (location, context) => {
        const fail = (
          code: 'UNSUPPORTED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CODEC',
          message: string,
        ) =>
          new TemporalOperationError({
            code,
            message,
            operationId: operation.descriptor.id,
            resource: location.resource,
            outcome: 'not-dispatched',
            retry: 'do-not-retry',
          });
        const configured = await options.decoder(location, context);
        if (!configured)
          throw fail(
            'UNSUPPORTED',
            'A decoder is unavailable for this payload context.',
          );
        const { context: codec, mode } = configured.provenance;
        const scope = context.request.scope;
        if (
          codec.authorizationKey !== scope.authorizationKey ||
          codec.connectionId !== scope.connectionId ||
          !('namespace' in location.resource) ||
          codec.namespace !== location.resource.namespace ||
          mode === 'browser-http'
        ) {
          throw fail(
            'FORBIDDEN',
            'The codec is outside the current request scope.',
          );
        }
        const payload = await options.resolve(location, context);
        if (!payload)
          throw fail('NOT_FOUND', 'The recorded payload could not be found.');
        let projection: WirePayload | undefined;
        if (operation === payloadOperations.download) {
          if (!configured.download)
            throw fail(
              'UNSUPPORTED',
              'External payload resolution is unavailable.',
            );
          projection = await configured.download(payload, context.signal);
        } else {
          [projection] = await configured.decode([payload], context.signal);
        }
        if (!projection)
          throw fail('CODEC', 'The decoder did not return a payload.');
        return {
          original: { ...location, payload },
          decoded: projection,
          provenance: configured.provenance,
        };
      }),
  );
}

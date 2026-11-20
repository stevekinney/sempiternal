import { referenceKey } from 'temporal-integration';
import type { ConnectionContext } from 'temporal-integration';
import { projectPayload } from 'temporal-integration/codecs';
import type {
  Interpreter,
  PayloadDecoder,
  PayloadProjection,
  PayloadSource,
} from 'temporal-integration/codecs';
import { createReadResource } from './read-resource.svelte.js';
import type { ResourceResult } from './read-resource.svelte.js';

/** Keep the raw payload and each codec projection separately scoped. */
export function createPayloadResource(options: {
  scope: () => ConnectionContext;
  readPayload: () => PayloadSource;
  decoder?: () => PayloadDecoder | undefined;
  interpreters?: Readonly<Record<string, Interpreter>>;
  initial?: ResourceResult<PayloadProjection>;
}) {
  const source = () => ({
    scope: options.scope(),
    payload: options.readPayload(),
    decoder: options.decoder?.(),
  });
  return createReadResource({
    operationId: 'payload.decode',
    readInput: source,
    key: ({ payload, scope, decoder }) =>
      JSON.stringify([
        scope.authorizationKey,
        referenceKey(payload.resource),
        payload.fieldPath,
        payload.payload,
        decoder?.provenance.configurationId,
        decoder?.provenance.mode,
      ]),
    scopeKey: ({ payload, scope, decoder }) =>
      JSON.stringify([
        scope.connectionId,
        scope.authorizationKey,
        'namespace' in payload.resource ? payload.resource.namespace : '',
        decoder?.provenance.configurationId,
      ]),
    initial: options.initial,
    shouldRefreshSeed: (projection, { decoder }) =>
      decoder?.provenance.mode === 'browser-http' &&
      projection.decoded === undefined,
    async read({ payload, scope, decoder }, signal) {
      if (
        !decoder ||
        (decoder.provenance.mode === 'browser-http' &&
          typeof window === 'undefined')
      ) {
        return projectPayload(payload, undefined, options.interpreters);
      }
      const context = decoder.provenance.context;
      if (
        context.connectionId !== scope.connectionId ||
        context.authorizationKey !== scope.authorizationKey ||
        !('namespace' in payload.resource) ||
        payload.resource.namespace !== context.namespace
      )
        throw new Error('Payload decoder context does not match this payload');
      const [decoded] = await decoder.decode([payload.payload], signal);
      if (!decoded) throw new Error('Payload decoder returned no projection');
      return projectPayload(
        payload,
        { provenance: decoder.provenance, payload: decoded },
        options.interpreters,
      );
    },
  });
}

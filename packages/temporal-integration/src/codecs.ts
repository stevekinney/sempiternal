import { z } from 'zod';
import { readJson } from './http.js';
import { defineOperation } from './operation.js';
import {
  connectionContextSchema,
  identifierSchema,
  namespaceSchema,
  resourceReferenceSchema,
} from './references.js';
import { TemporalOperationError, canceled } from './protocol.js';
import type { OperationError } from './protocol.js';
import type { ConnectionContext, ResourceReference } from './references.js';
import { base64ToBytes, payloadSchema, wireValueSchema } from './wire.js';
import type { WirePayload, WireValue } from './wire.js';

export type PayloadSource = {
  resource: ResourceReference;
  fieldPath: readonly (string | number)[];
  payload: WirePayload;
};
export type CodecContext = ConnectionContext & { namespace: string };
export type CodecProvenance = {
  configurationId: string;
  context: CodecContext;
  mode: 'server-converter' | 'server-http' | 'browser-http';
};
export type PayloadInterpretation =
  | { state: 'absent' }
  | { state: 'interpreted'; encoding: string; value: WireValue }
  | { state: 'unknown'; encoding?: string }
  | { state: 'error'; encoding: string };
export type PayloadProjection = {
  original: PayloadSource;
  decoded?: { provenance: CodecProvenance; payload: WirePayload };
  interpretation: PayloadInterpretation;
};
export type PayloadDecoder = {
  provenance: CodecProvenance;
  decode(
    payloads: readonly WirePayload[],
    signal?: AbortSignal,
  ): Promise<readonly WirePayload[]>;
};
export type Interpreter = (
  bytes: Uint8Array,
  metadata: Readonly<Record<string, string>>,
) => WireValue;

const interpreters: Readonly<Record<string, Interpreter>> = {
  'binary/null': () => null,
  'json/plain': (bytes) =>
    wireValueSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    ),
  'text/plain': (bytes) =>
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
};

/** Interpret the bytes of a single payload only after explicit codec selection. */
export function interpretPayload(
  payload: WirePayload,
  custom: Readonly<Record<string, Interpreter>> = {},
): PayloadInterpretation {
  const metadata = payload.metadata ?? {};
  if (payload.externalPayloads?.length) return { state: 'unknown' };
  let encoding: string | undefined;
  try {
    if (metadata.encoding)
      encoding = new TextDecoder('utf-8', { fatal: true }).decode(
        base64ToBytes(metadata.encoding),
      );
  } catch {
    return { state: 'unknown' };
  }
  if (!encoding)
    return payload.data === undefined
      ? { state: 'absent' }
      : { state: 'unknown' };
  const interpret =
    (Object.hasOwn(custom, encoding) ? custom[encoding] : undefined) ??
    (Object.hasOwn(interpreters, encoding)
      ? interpreters[encoding]
      : undefined);
  if (!interpret) return { state: 'unknown', encoding };
  try {
    return {
      state: 'interpreted',
      encoding,
      value: interpret(base64ToBytes(payload.data ?? ''), metadata),
    };
  } catch {
    return { state: 'error', encoding };
  }
}

export function projectPayload(
  original: PayloadSource,
  decoded?: PayloadProjection['decoded'],
  custom?: Readonly<Record<string, Interpreter>>,
): PayloadProjection {
  return {
    original,
    decoded,
    interpretation: interpretPayload(
      decoded?.payload ?? original.payload,
      custom,
    ),
  };
}

const codecBatch = z.strictObject({
  payloads: z.array(payloadSchema).max(128),
});

function codecError(code: OperationError['code'], message: string) {
  return new TemporalOperationError({
    code,
    message,
    operationId: 'payload.codec',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });
}

/** Connect to a trusted codec endpoint using credentials configured for that endpoint. */
export function createHttpCodec(options: {
  endpoint: string | URL;
  provenance: CodecProvenance & { mode: 'server-http' | 'browser-http' };
  storageAware?: boolean;
  headers?: () => HeadersInit | Promise<HeadersInit>;
  credentials?: RequestCredentials;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}) {
  const endpoint = new URL(options.endpoint);
  if (
    !['https:', 'http:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash ||
    endpoint.search
  ) {
    throw new Error('Invalid codec endpoint');
  }
  const request = options.fetch ?? globalThis.fetch;
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  const provenance = {
    ...options.provenance,
    context: { ...options.provenance.context },
  };
  let downloadActive = false;
  async function transform(
    direction: 'encode' | 'decode' | 'download',
    input: readonly WirePayload[],
    callerSignal?: AbortSignal,
  ) {
    if (callerSignal?.aborted) throw canceled('payload.codec');
    if (
      direction === 'download' &&
      (!options.storageAware ||
        input.length !== 1 ||
        !input[0]?.externalPayloads?.length)
    ) {
      throw codecError(
        'UNSUPPORTED',
        'This codec does not support explicit download for this payload.',
      );
    }
    if (
      direction === 'decode' &&
      !options.storageAware &&
      input.some((payload) => payload.externalPayloads?.length)
    ) {
      throw codecError(
        'UNSUPPORTED',
        'This codec does not support lazy external payload references.',
      );
    }
    if (direction === 'download' && downloadActive)
      throw codecError(
        'UNAVAILABLE',
        'A payload download is already active for this codec context.',
      );
    if (direction === 'download') downloadActive = true;
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
    const signal = callerSignal
      ? AbortSignal.any([timeout, callerSignal])
      : timeout;
    try {
      const url = new URL(endpoint);
      url.pathname = url.pathname.replace(/\/$/, '') + '/' + direction;
      if (direction === 'decode' && options.storageAware)
        url.searchParams.set('preserveStorageRefs', 'true');
      const headers = new Headers(await options.headers?.());
      headers.set('content-type', 'application/json');
      headers.set('x-namespace', provenance.context.namespace);
      const body = JSON.stringify(codecBatch.parse({ payloads: input }));
      if (new TextEncoder().encode(body).byteLength > maxBytes)
        throw codecError(
          'CODEC',
          'Payload batch exceeded the codec request limit.',
        );
      const response = await request(url, {
        method: 'POST',
        headers,
        body,
        signal,
        cache: 'no-store',
        redirect: 'error',
        credentials: options.credentials ?? 'omit',
      });
      if (response.status === 401)
        throw codecError(
          'UNAUTHENTICATED',
          'Codec authentication is required.',
        );
      if (response.status === 403)
        throw codecError(
          'FORBIDDEN',
          'Codec access to this namespace was denied.',
        );
      if (!response.ok)
        throw codecError(
          'CODEC',
          'The codec could not transform this payload batch.',
        );
      const { payloads } = codecBatch.parse(await readJson(response, maxBytes));
      if (payloads.length !== input.length)
        throw codecError(
          'CODEC',
          'The codec response changed the number of payloads.',
        );
      signal.throwIfAborted();
      return payloads;
    } catch (error) {
      if (callerSignal?.aborted) throw canceled('payload.codec');
      if (error instanceof TemporalOperationError) throw error;
      throw codecError(
        timeout.aborted ? 'DEADLINE_EXCEEDED' : 'CODEC',
        timeout.aborted
          ? 'The codec deadline elapsed.'
          : 'The codec response could not be read.',
      );
    } finally {
      if (direction === 'download') downloadActive = false;
    }
  }

  return {
    provenance,
    encode: (payloads: readonly WirePayload[], signal?: AbortSignal) =>
      transform('encode', payloads, signal),
    decode: (payloads: readonly WirePayload[], signal?: AbortSignal) =>
      transform('decode', payloads, signal),
    async download(payload: WirePayload, signal?: AbortSignal) {
      const [downloaded] = await transform('download', [payload], signal);
      if (!downloaded)
        throw codecError(
          'CODEC',
          'The codec did not return the downloaded payload.',
        );
      return downloaded;
    },
  };
}

const payloadLocator = z.strictObject({
  resource: resourceReferenceSchema.refine(
    (reference) => 'namespace' in reference,
  ),
  fieldPath: z
    .array(z.union([identifierSchema, z.number().int().nonnegative()]))
    .min(1)
    .max(24),
});
const codecProjection = z.strictObject({
  original: payloadLocator.extend({ payload: payloadSchema }),
  decoded: payloadSchema,
  provenance: z.strictObject({
    configurationId: identifierSchema,
    context: connectionContextSchema.extend({ namespace: namespaceSchema }),
    mode: z.enum(['server-converter', 'server-http', 'browser-http']),
  }),
});
const payloadOperation = {
  family: 'payload',
  input: payloadLocator,
  output: codecProjection,
  behavior: 'read' as const,
  reference: ({ resource }: z.infer<typeof payloadLocator>) => resource,
};
export const payloadOperations = {
  decode: defineOperation({ ...payloadOperation, id: 'payload.decode' }),
  download: defineOperation({ ...payloadOperation, id: 'payload.download' }),
};

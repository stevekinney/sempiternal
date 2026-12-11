import { once } from 'node:events';
import { createServer } from 'node:http';
import { z } from 'zod';
import type { PayloadCodec } from '@temporalio/common';
import proto from '@temporalio/proto';
import type { createHttpCodec } from '../codecs.js';
import { normalizePayload } from './data-converter.js';
import { readJson } from '../http.js';
import { payloadSchema } from '../wire.js';
import type { WirePayload } from '../wire.js';

export type CodecServerContext = {
  namespace: string | undefined;
  signal: AbortSignal;
};

export type CodecServerTransform = (
  payloads: readonly WirePayload[],
  context: CodecServerContext,
) => readonly WirePayload[] | Promise<readonly WirePayload[]>;

export type CodecServerOptions = {
  authorize?: (
    request: Request,
    context: CodecServerContext,
  ) =>
    | ('allowed' | 'unauthenticated' | 'forbidden')
    | Promise<'allowed' | 'unauthenticated' | 'forbidden'>;
  allowedOrigins?: readonly string[];
  maxBytes?: number;
} & (
  | { codec: PayloadCodec; encode?: never; decode?: never }
  | {
      codec?: never;
      encode: CodecServerTransform;
      decode: CodecServerTransform;
    }
);

const { Payload } = proto.temporal.api.common.v1;
const defaultMaximumBytes = 8 * 1024 * 1024;
const codecBatch = z.strictObject({
  payloads: z.array(payloadSchema).max(128),
});

/** Serve the Temporal Codec Server HTTP contract with host-provided transforms. */
export function createCodecServerHandler(options: CodecServerOptions) {
  const transforms = options.codec ?? options;
  if (
    typeof transforms.encode !== 'function' ||
    typeof transforms.decode !== 'function'
  ) {
    throw new Error('Codec Server requires encode and decode methods');
  }
  const maxBytes = options.maxBytes ?? defaultMaximumBytes;
  const origins = new Set(options.allowedOrigins);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error('Invalid Codec Server byte limit');
  }
  for (const origin of origins) {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      (url.protocol !== 'https:' && url.protocol !== 'http:')
    ) {
      throw new Error('Codec Server requires explicit HTTP or HTTPS origins');
    }
  }
  return async (request: Request) => {
    const headers = new Headers({
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      vary: 'origin',
    });
    const respond = (status: number, body: string | null = null) =>
      new Response(body, { status, headers });
    const origin = request.headers.get('origin');
    if (origin !== null) {
      if (!origins.has(origin)) return respond(403);
      headers.set('access-control-allow-origin', origin);
    }
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz' && request.method === 'GET')
      return respond(204);
    if (pathname !== '/encode' && pathname !== '/decode') return respond(404);
    if (request.method === 'OPTIONS') {
      headers.set('access-control-allow-methods', 'POST, OPTIONS');
      headers.set(
        'access-control-allow-headers',
        'Content-Type, Authorization, X-Namespace',
      );
      return respond(204);
    }
    if (request.method !== 'POST') {
      headers.set('allow', 'POST, OPTIONS');
      return respond(405);
    }
    if (
      request.headers
        .get('content-type')
        ?.split(';', 1)[0]
        ?.trim()
        .toLowerCase() !== 'application/json'
    )
      return respond(415);

    const context = {
      namespace: request.headers.get('x-namespace') ?? undefined,
      signal: request.signal,
    };
    try {
      const access = options.authorize
        ? await options.authorize(request, context)
        : 'allowed';
      if (access === 'unauthenticated') return respond(401);
      if (access !== 'allowed') return respond(403);
    } catch {
      return respond(500);
    }

    let input;
    try {
      input = codecBatch.parse(await readJson(request, maxBytes));
    } catch {
      return respond(400);
    }
    if (input.payloads.some((payload) => payload.externalPayloads?.length)) {
      return respond(422);
    }
    try {
      request.signal.throwIfAborted();
      const direction = pathname === '/encode' ? 'encode' : 'decode';
      const payloads = options.codec
        ? (
            await options.codec[direction](
              input.payloads.map((payload) => Payload.fromObject(payload)),
            )
          ).map(normalizePayload)
        : await options[direction](input.payloads, context);
      if (payloads.length !== input.payloads.length) return respond(422);
      const body = JSON.stringify(codecBatch.parse({ payloads }));
      if (Buffer.byteLength(body) > maxBytes) return respond(422);
      headers.set('content-type', 'application/json');
      return respond(200, body);
    } catch {
      return respond(422);
    }
  };
}

/** Adapt a configured HTTP Codec Server to the Temporal TypeScript SDK. */
export function createRemotePayloadCodec(
  codec: Pick<ReturnType<typeof createHttpCodec>, 'encode' | 'decode'>,
): PayloadCodec {
  return {
    async encode(payloads) {
      return (await codec.encode(payloads.map(normalizePayload))).map(
        (payload) => Payload.fromObject(payload),
      );
    },
    async decode(payloads) {
      return (await codec.decode(payloads.map(normalizePayload))).map(
        (payload) => Payload.fromObject(payload),
      );
    },
  };
}

/** Bind a local Codec Server to loopback and return its address and shutdown handle. */
export async function startCodecServer(
  options: CodecServerOptions & { port?: number },
) {
  const handler = createCodecServerHandler(options);
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 10_000 },
    async (incoming, outgoing) => {
      const controller = new AbortController();
      outgoing.once('close', () => controller.abort());
      try {
        const method = incoming.method ?? 'GET';
        const headers = new Headers();
        for (const [name, values] of Object.entries(incoming.headersDistinct)) {
          for (const value of values ?? []) headers.append(name, value);
        }
        const init: RequestInit & { duplex: 'half' } = {
          method,
          headers,
          duplex: 'half',
          signal: controller.signal,
        };
        if (method !== 'GET' && method !== 'HEAD') {
          const chunks = incoming.iterator({ destroyOnReturn: false });
          init.body = new ReadableStream<Uint8Array<ArrayBuffer>>({
            async pull(stream) {
              const { done, value } = await chunks.next();
              if (done) stream.close();
              else if (value instanceof Uint8Array)
                stream.enqueue(Uint8Array.from(value));
              else stream.error(new Error('Invalid HTTP request chunk'));
            },
            async cancel() {
              await chunks.return?.();
            },
          });
        }
        const relative = incoming.url ?? '/';
        const url = new URL(relative, 'http://127.0.0.1');
        const result = await handler(new Request(url, init));
        outgoing.writeHead(result.status, Object.fromEntries(result.headers));
        outgoing.end(new Uint8Array(await result.arrayBuffer()));
      } catch {
        if (!outgoing.headersSent && !outgoing.destroyed) {
          outgoing.writeHead(400).end();
        } else {
          outgoing.destroy();
        }
      }
    },
  );
  const listening = once(server, 'listening');
  server.listen(options.port ?? 0, '127.0.0.1');
  await listening;
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing Codec Server address');
  let stopping: Promise<void> | undefined;
  const close = () =>
    (stopping ??= new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    ));
  return {
    address: `http://127.0.0.1:${address.port}`,
    close,
    [Symbol.asyncDispose]: close,
  };
}

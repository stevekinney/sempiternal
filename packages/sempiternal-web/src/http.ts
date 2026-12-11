import {
  TemporalOperationError,
  canceled,
  failureSchema,
  protocolVersion,
  successSchema,
} from './protocol.js';
import type { OperationTransport } from './operation.js';
import type { ConnectionContext } from './references.js';

export type HttpTransportOptions = {
  endpoint: string | URL;
  context: ConnectionContext;
  fetch?: typeof fetch;
  headers?: () => HeadersInit | Promise<HeadersInit>;
  credentials?: RequestCredentials;
  maxReadTimeoutMs?: number;
};

/** Read bounded UTF-8 JSON from an untrusted HTTP peer. */
export async function readJson(
  body: Request | Response,
  limit: number,
): Promise<unknown> {
  const reader = body.body?.getReader();
  if (!reader) throw new Error('Missing JSON body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let size = 0;
  let complete = false;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) throw new Error('JSON body exceeded byte limit');
      chunks.push(decoder.decode(next.value, { stream: true }));
    }
    complete = true;
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join(''));
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Create a browser transport for a trusted, application-owned Fetch route. */
export function createHttpTransport(
  options: HttpTransportOptions,
): OperationTransport {
  const context = Object.freeze({ ...options.context });
  const request = options.fetch ?? globalThis.fetch;
  return {
    context,
    async execute(operation, input, requestOptions) {
      const operationId = operation.descriptor.id;
      const parsed = operation.input.safeParse(input);
      if (!parsed.success) {
        throw new TemporalOperationError({
          code: 'INVALID_INPUT',
          operationId,
          message: 'Invalid operation parameters.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      }
      const command = operation.descriptor.behavior === 'command';
      const timeout = AbortSignal.timeout(
        Math.min(
          requestOptions?.timeoutMs ?? 30_000,
          options.maxReadTimeoutMs ?? 60_000,
        ),
      );
      const signal = requestOptions?.signal
        ? AbortSignal.any([timeout, requestOptions.signal])
        : timeout;
      let dispatched = false;
      try {
        const headers = new Headers(await options.headers?.());
        headers.set('content-type', 'application/json');
        headers.set('accept', 'application/json');
        signal.throwIfAborted();
        dispatched = true;
        const response = await request(options.endpoint, {
          method: 'POST',
          headers,
          credentials: options.credentials ?? 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal,
          body: JSON.stringify({
            version: protocolVersion,
            operation: operationId,
            context,
            input: parsed.data,
          }),
        });
        let body: unknown;
        try {
          body = await readJson(response, 32 * 1024 * 1024);
        } catch (cause) {
          signal.throwIfAborted();
          throw new TemporalOperationError(
            {
              code: 'INVALID_RESPONSE',
              operationId,
              message: 'The server returned an invalid operation response.',
              outcome: 'not-dispatched',
              retry: 'do-not-retry',
            },
            { cause },
          );
        }
        signal.throwIfAborted();
        const success = successSchema.safeParse(body);
        if (response.ok && success.success) {
          const result = operation.output.safeParse(success.data.data);
          if (result.success) return result.data;
        }
        const failure = failureSchema.safeParse(body);
        if (
          !response.ok &&
          failure.success &&
          failure.data.error.operationId === operationId
        ) {
          throw new TemporalOperationError(failure.data.error);
        }
        throw new TemporalOperationError({
          code: 'INVALID_RESPONSE',
          operationId,
          message: 'The server returned an invalid operation response.',
          outcome: 'not-dispatched',
          retry: 'do-not-retry',
        });
      } catch (error) {
        if (
          error instanceof TemporalOperationError &&
          error.detail.code !== 'INVALID_RESPONSE'
        )
          throw error;
        if (command && dispatched) {
          throw new TemporalOperationError(
            {
              code: 'UNKNOWN_OUTCOME',
              operationId,
              resource: operation.reference(parsed.data, context),
              correlation: operation.correlation?.(parsed.data),
              message: 'The operation outcome could not be confirmed.',
              retry: 'reconcile-first',
              outcome: 'unknown',
            },
            { cause: error },
          );
        }
        if (requestOptions?.signal?.aborted) throw canceled(operationId);
        if (error instanceof TemporalOperationError) throw error;
        // The server diagnoses a worker-dependent call inside its own deadline. When this
        // client's deadline fires first, that diagnosis never arrives, so a missing worker can't
        // be ruled out and a blind retry would wait out the same deadline again.
        const waitingOnWorker =
          timeout.aborted && operation.descriptor.requiresWorker;
        throw new TemporalOperationError(
          {
            code: timeout.aborted ? 'DEADLINE_EXCEEDED' : 'UNAVAILABLE',
            operationId,
            message: waitingOnWorker
              ? "The operation deadline elapsed before the server answered. A worker polling the Workflow's task queue must answer this operation; check that one is running."
              : timeout.aborted
                ? 'The operation deadline elapsed.'
                : 'The application endpoint could not be reached.',
            outcome: 'not-dispatched',
            retry: command
              ? 'do-not-retry'
              : waitingOnWorker
                ? 'unknown'
                : 'safe-to-retry',
          },
          { cause: error },
        );
      }
    },
  };
}

import { readJson } from '../http.js';
import {
  operationErrorStatus,
  operationRequestSchema,
  protocolVersion,
} from '../protocol.js';
import type { OperationError } from '../protocol.js';
import type { RequestContext } from './authorization.js';
import type { OperationExecutor } from './execute.js';

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function fail(
  code: OperationError['code'],
  operationId: string,
  message: string,
  status = operationErrorStatus({ code }),
) {
  return json(
    {
      version: protocolVersion,
      ok: false,
      error: {
        code,
        operationId,
        message,
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    },
    status,
  );
}

export function createHttpHandler(options: {
  executor: OperationExecutor;
  origin: string;
  authenticate(
    request: Request,
  ): Promise<RequestContext | undefined> | RequestContext | undefined;
  maxBodyBytes?: number;
  onUnexpectedError?: (name: string) => void;
}) {
  const origin = new URL(options.origin).origin;
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST')
      return fail('INVALID_INPUT', '', 'Use POST for operation requests.', 405);
    if (
      request.headers.get('content-type')?.split(';')[0]?.trim() !==
      'application/json'
    ) {
      return fail('INVALID_INPUT', '', 'Use a JSON operation envelope.', 415);
    }
    const receivedOrigin = request.headers.get('origin');
    if (receivedOrigin && receivedOrigin !== origin)
      return fail('FORBIDDEN', '', 'Cross-origin operation denied.');
    let command: ReturnType<typeof operationRequestSchema.parse>;
    try {
      const body = await readJson(request, options.maxBodyBytes ?? 1_048_576);
      const result = operationRequestSchema.safeParse(body);
      if (!result.success)
        return fail('INVALID_INPUT', '', 'Invalid operation envelope.');
      command = result.data;
    } catch {
      return fail(
        'INVALID_INPUT',
        '',
        'Invalid or oversized JSON operation envelope.',
      );
    }
    const id = command.operation;
    if (
      options.executor.descriptor(id)?.behavior === 'command' &&
      receivedOrigin !== origin
    ) {
      return fail(
        'FORBIDDEN',
        id,
        'A same-origin mutation request is required.',
      );
    }
    try {
      const context = await options.authenticate(request);
      if (!context)
        return fail('UNAUTHENTICATED', id, 'Authentication is required.');
      const envelope = await options.executor.execute(
        id,
        command.input,
        command.context,
        context,
        { signal: request.signal },
      );
      return json(
        envelope,
        envelope.ok ? 200 : operationErrorStatus(envelope.error),
      );
    } catch (error) {
      options.onUnexpectedError?.(
        error instanceof Error ? error.name : 'Error',
      );
      return fail('INTERNAL', id, 'The operation could not be completed.');
    }
  };
}

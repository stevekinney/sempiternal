// Typed gateway stubs for the stubbed Playwright project. A page calls `POST /temporal/<connection>`
// with an operation envelope; a stub answers it with a typed envelope. Every stubbed answer is
// validated against its operation's output schema and every failure against the protocol's failure
// schema, so a stub that drifts from the contract throws instead of letting a test pass on a shape
// the gateway would never send.

import type { Page, Route } from '@playwright/test';
import * as web from 'sempiternal-web';
import * as codecs from 'sempiternal-web/codecs';
import type { OperationError } from 'sempiternal-web';

type AnyOperation = {
  descriptor: { id: string; behavior: string };
  input: { safeParse(value: unknown): { success: boolean } };
  output: {
    safeParse(value: unknown): {
      success: boolean;
      error?: { message: string };
    };
  };
};

const isOperation = (value: unknown): value is AnyOperation =>
  typeof value === 'object' &&
  value !== null &&
  'descriptor' in value &&
  typeof (value as AnyOperation).descriptor?.id === 'string' &&
  typeof (value as AnyOperation).output?.safeParse === 'function';

/**
 * Every operation sempiternal-web exports, by id, found by walking its exported operation groups. The
 * payload operations are exported from the `sempiternal-web/codecs` entry, so that one is walked too.
 */
export function collectOperations(
  exports: Record<string, unknown> = {
    ...(web as Record<string, unknown>),
    ...(codecs as Record<string, unknown>),
  },
): Map<string, AnyOperation> {
  const operations = new Map<string, AnyOperation>();
  for (const value of Object.values(exports)) {
    if (isOperation(value)) operations.set(value.descriptor.id, value);
    else if (typeof value === 'object' && value !== null) {
      for (const member of Object.values(value))
        if (isOperation(member)) operations.set(member.descriptor.id, member);
    }
  }
  return operations;
}

export type StubAnswer =
  { data: unknown } | { error: Omit<OperationError, 'operationId'> };
export type StubHandlers = Record<
  string,
  (input: unknown) => StubAnswer | Promise<StubAnswer>
>;

const notFoundAnswer = (): StubAnswer => ({
  error: {
    code: 'NOT_FOUND',
    message: 'The stub has no answer for this read.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
});

export type Envelope = {
  version: 1;
  operation: string;
  context: { connectionId: string; authorizationKey: string };
  input: unknown;
};

export type GatewayStubOptions = {
  /**
   * What an operation with no handler gets. By default the stub throws, so a spec that forgot a
   * read fails loudly. `not-found` is an explicit opt-in for a spec that follows links onto pages
   * its handlers were not written for: each such read is answered with a valid `NOT_FOUND` error.
   */
  unstubbed?: 'throw' | 'not-found';
};

/** Builds the response envelope for one request, throwing when a stubbed answer breaks its contract. */
export async function answerEnvelope(
  request: Envelope,
  handlers: StubHandlers,
  operations: Map<string, AnyOperation> = collectOperations(),
  options: GatewayStubOptions = {},
): Promise<{ status: number; body: unknown }> {
  const operation = operations.get(request.operation);
  if (operation === undefined)
    throw new Error(
      `The stub was asked for ${request.operation}, which is not a sempiternal-web operation.`,
    );
  const handler =
    handlers[request.operation] ??
    (options.unstubbed === 'not-found' ? notFoundAnswer : undefined);
  if (handler === undefined)
    throw new Error(`No stub is registered for ${request.operation}.`);
  const answer = await handler(request.input);
  if ('error' in answer) {
    const error = { ...answer.error, operationId: request.operation };
    const parsed = web.operationErrorSchema.safeParse(error);
    if (!parsed.success)
      throw new Error(
        `The stubbed error for ${request.operation} breaks the protocol failure schema: ${parsed.error.message}`,
      );
    return {
      status: web.operationErrorStatus(parsed.data),
      body: { version: 1, ok: false, error: parsed.data },
    };
  }
  const parsed = operation.output.safeParse(answer.data);
  if (!parsed.success) {
    throw new Error(
      `The stubbed response for ${request.operation} breaks its output schema: ${parsed.error?.message ?? 'invalid'}`,
    );
  }
  return { status: 200, body: { version: 1, ok: true, data: answer.data } };
}

/** Intercepts the gateway route of a page and answers each request from the handlers. */
export async function installGatewayStub(
  page: Page,
  handlers: StubHandlers,
  options: GatewayStubOptions = {},
): Promise<{ requests: Envelope[] }> {
  const requests: Envelope[] = [];
  const operations = collectOperations();
  await page.route('**/temporal/*', async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const envelope = route.request().postDataJSON() as Envelope;
    requests.push(envelope);
    const { status, body } = await answerEnvelope(
      envelope,
      handlers,
      operations,
      options,
    );
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  return { requests };
}

/** A `namespace.list` handler for the namespaces a test wants the switcher to show. */
export function namespaceListHandler(names: readonly string[]): StubHandlers {
  return {
    'namespace.list': () => ({
      data: {
        entries: names.map((name, index) => ({
          namespaceInfo: {
            id: `id-${index}`,
            name,
            description: '',
            ownerEmail: '',
            state: 'registered',
            stateCode: 1,
          },
          isGlobal: false,
          historyArchival: { state: 'disabled', stateCode: 1 },
          visibilityArchival: { state: 'disabled', stateCode: 1 },
          observation: {},
        })),
        observation: {},
      },
    }),
  };
}

/**
 * An `artifact.list` handler for a run page: every run view asks which artifacts name the run, and
 * these answer with the artifacts a test gives it, none by default.
 */
export function runArtifactsHandler(
  artifacts: readonly unknown[] = [],
): StubHandlers {
  return { 'artifact.list': () => ({ data: { artifacts: [...artifacts] } }) };
}

/** The `connection.capabilities` answer for one call: allowed, with the dispatch the host reports. */
export const capabilityHandler =
  (dispatch: 'direct' | 'review-plan-required'): StubHandlers[string] =>
  (input) => ({
    data: {
      observedAt: Date.now(),
      checks: (input as { checks: { operation: string }[] }).checks.map(
        ({ operation }) => ({
          operation,
          installation: 'installed',
          authorization: 'allowed',
          capability: { state: 'supported', maturity: 'stable' },
          dispatch,
        }),
      ),
    },
  });

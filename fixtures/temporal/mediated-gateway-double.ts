/**
 * SIMULATED model gateway and provider for the mediated model example. Both are loopback
 * servers in this process. The request paths, the receipt layout and the HMAC that
 * authenticates a receipt are stubs for this test. None of them is a Sempiternal contract.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';

type Reference = { scope: string; id: string };

type Lookup = {
  endpoint: string;
  credential: string;
  requestKey: string;
  connection: Reference;
  signal: AbortSignal;
};

/** What the gateway does with the next dispatch it admits. */
export type GatewayBehavior =
  | 'approve'
  | 'deny'
  | 'lose-denial'
  | 'lose-response'
  | 'cut-response'
  | 'unavailable-response'
  | 'no-response'
  | 'slow-provider';

/** A receipt that must not be accepted, on dispatch and on lookup alike. */
export type ReceiptForgery =
  'request-key' | 'connection' | 'gateway' | 'signature';

export const gatewayIdentity: Reference = {
  scope: 'simulated',
  id: 'gateway-double',
};

const unknownCount = { source: 'unknown' } as const;

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
    requestKey: string;
    connection: Reference;
    input?: string;
  };
}

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing loopback address.');
  return `http://127.0.0.1:${address.port}`;
}

export async function startGatewayDouble(secrets: {
  credential: string;
  authorizationCanary: string;
  output: string;
}) {
  const signingKey = randomUUID();
  const gatewayProviderKey = randomUUID();
  const counts = {
    admissions: 0,
    providerCalls: 0,
    directProviderCalls: 0,
    lookups: 0,
  };
  const received = {
    authorization: [] as (string | undefined)[],
    fixtureAuthorization: [] as (string | string[] | undefined)[],
    inputs: [] as (string | undefined)[],
    outputs: [] as string[],
  };
  let behavior: GatewayBehavior = 'approve';
  let forgery: ReceiptForgery | undefined;
  let lookupsAnswer = true;
  const admitted = new Map<string, unknown>();
  /** Reserved before the provider is called, so an overlapping repeat cannot call it again. */
  const settling = new Map<string, Promise<unknown>>();
  const heldProviderResponses: (() => void)[] = [];
  let holdProvider = false;
  const waiting = {
    admission: [] as (() => void)[],
    lookup: [] as (() => void)[],
  };
  const announce = (kind: keyof typeof waiting) => {
    for (const resolve of waiting[kind].splice(0)) resolve();
  };
  const next = (kind: keyof typeof waiting) =>
    new Promise<void>((resolve) => waiting[kind].push(resolve));

  const provider = createServer((request, response) => {
    counts.providerCalls++;
    if (request.headers.authorization !== `Bearer ${gatewayProviderKey}`)
      counts.directProviderCalls++;
    request.resume();
    const answer = () =>
      response
        .writeHead(200, {
          'x-fixture-receipt': `receipt_${randomUUID().replaceAll('-', '')}`,
        })
        .end(secrets.output);
    if (holdProvider) heldProviderResponses.push(answer);
    else answer();
  });
  const providerEndpoint = `${await listen(provider)}/model`;

  function sign(payload: string) {
    return createHmac('sha256', signingKey).update(payload).digest('hex');
  }

  function receipt(
    requestKey: string,
    connection: Reference,
    outcome: 'succeeded' | 'denied',
  ) {
    const payload = JSON.stringify({
      gateway:
        forgery === 'gateway'
          ? { scope: 'simulated', id: 'other-gateway' }
          : gatewayIdentity,
      requestKey: forgery === 'request-key' ? 'other-key' : requestKey,
      connection:
        forgery === 'connection'
          ? { scope: connection.scope, id: 'other-connection' }
          : connection,
      outcome,
      recordId: `record-${randomUUID().slice(0, 13)}`,
      usage:
        outcome === 'succeeded'
          ? {
              inputTokens: { source: 'provider-reported', tokens: 3 },
              outputTokens: { source: 'provider-reported', tokens: 5 },
              cachedInputTokens: unknownCount,
              reasoningTokens: unknownCount,
            }
          : undefined,
      charge:
        outcome === 'succeeded'
          ? { basis: 'authoritative', amount: '0.0001', currency: 'USD' }
          : undefined,
    });
    return {
      payload,
      signature:
        forgery === 'signature' ? sign('something else') : sign(payload),
      output: outcome === 'succeeded' ? secrets.output : undefined,
    };
  }

  async function callProvider() {
    const response = await fetch(providerEndpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${gatewayProviderKey}` },
    });
    await response.text();
  }

  function send(response: ServerResponse, status: number, body: unknown) {
    response
      .writeHead(status, { 'content-type': 'application/json' })
      .end(JSON.stringify(body));
  }

  async function dispatch(request: IncomingMessage, response: ServerResponse) {
    const { requestKey, connection, input } = await readBody(request);
    received.inputs.push(input);
    // One dispatch per key: a repeat answers with the first receipt, once it exists.
    const earlier = admitted.get(requestKey) ?? settling.get(requestKey);
    if (earlier) return send(response, 200, await earlier);
    const scripted = behavior;
    if (scripted === 'deny' || scripted === 'lose-denial') {
      const denial = receipt(requestKey, connection, 'denied');
      admitted.set(requestKey, denial);
      if (scripted === 'lose-denial') return void response.destroy();
      return send(response, 403, denial);
    }
    counts.admissions++;
    holdProvider = scripted === 'slow-provider';
    const settled = callProvider().then(() => {
      const approved = receipt(requestKey, connection, 'succeeded');
      admitted.set(requestKey, approved);
      return approved;
    });
    settling.set(requestKey, settled);
    if (scripted === 'slow-provider') {
      // The provider answers only when the test releases it, so lookups find nothing yet.
      announce('admission');
      return void settled.catch(() => {});
    }
    const approved = await settled;
    announce('admission');
    if (scripted === 'no-response') return;
    if (scripted === 'lose-response') return void response.destroy();
    if (scripted === 'unavailable-response')
      return send(response, 503, { error: 'unavailable' });
    if (scripted === 'cut-response') {
      const body = JSON.stringify(approved);
      response.writeHead(200, { 'content-length': Buffer.byteLength(body) });
      return void response.write(body.slice(0, body.length / 2), () =>
        response.destroy(),
      );
    }
    send(response, 200, approved);
  }

  async function lookUp(request: IncomingMessage, response: ServerResponse) {
    const { requestKey } = await readBody(request);
    counts.lookups++;
    const stored = admitted.get(requestKey);
    if (stored && lookupsAnswer) send(response, 200, stored);
    else send(response, 404, { error: 'not found' });
    announce('lookup');
  }

  const gateway = createServer((request, response) => {
    received.authorization.push(request.headers.authorization);
    received.fixtureAuthorization.push(
      request.headers['x-fixture-authorization'],
    );
    if (request.headers.authorization !== `Bearer ${secrets.credential}`) {
      request.resume();
      return void response.writeHead(401).end();
    }
    void (request.url === '/dispatch' ? dispatch : lookUp)(
      request,
      response,
    ).catch(() => response.destroy());
  });
  const endpoint = await listen(gateway);

  function post(path: string, lookup: Lookup, input?: string) {
    return fetch(`${lookup.endpoint}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${lookup.credential}`,
        'x-fixture-authorization': secrets.authorizationCanary,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        requestKey: lookup.requestKey,
        connection: lookup.connection,
        input,
      }),
      redirect: 'error',
      signal: lookup.signal,
    });
  }

  async function readReceipt(response: Response) {
    const body = (await response.json()) as { output?: string };
    if (body.output !== undefined) received.outputs.push(body.output);
    return body;
  }

  return {
    endpoint,
    providerEndpoint,
    counts,
    received,
    /** The host-owned requester a mediated Activity is given. */
    requester: {
      async dispatch(request: Lookup & { input: string }) {
        let response: Response;
        try {
          response = await post('/dispatch', request, request.input);
        } catch (error) {
          // Only a refused connection proves that the gateway received nothing.
          const cause = (error as { cause?: { code?: string } }).cause;
          if (cause?.code === 'ECONNREFUSED') return { sent: false as const };
          throw error;
        }
        return { sent: true as const, receipt: await readReceipt(response) };
      },
      async lookUp(request: Lookup) {
        const response = await post('/receipts', request);
        if (response.status !== 404) return readReceipt(response);
        await response.body?.cancel();
        return undefined;
      },
    },
    /** STUB authentication: an HMAC shared inside this process. */
    verifyReceipt(value: unknown) {
      const { payload, signature } = (value ?? {}) as {
        payload?: unknown;
        signature?: unknown;
      };
      if (typeof payload !== 'string' || typeof signature !== 'string') return;
      const expected = Buffer.from(sign(payload));
      const actual = Buffer.from(signature);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        return;
      return JSON.parse(payload);
    },
    script(options: {
      behavior?: GatewayBehavior;
      forgery?: ReceiptForgery;
      lookupsAnswer?: boolean;
    }) {
      behavior = options.behavior ?? 'approve';
      forgery = options.forgery;
      lookupsAnswer = options.lookupsAnswer ?? true;
      Object.assign(counts, {
        admissions: 0,
        providerCalls: 0,
        directProviderCalls: 0,
        lookups: 0,
      });
    },
    nextAdmission: () => next('admission'),
    nextLookup: () => next('lookup'),
    releaseProvider() {
      holdProvider = false;
      for (const answer of heldProviderResponses.splice(0)) answer();
    },
    async [Symbol.asyncDispose]() {
      for (const server of [gateway, provider]) {
        server.closeAllConnections();
        server.close();
      }
    },
  };
}

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';

export type ModelCall = 'a' | 'b';

/** The final counts the stub reports for each logical call. */
export const modelUsage = {
  a: { inputTokens: 11, outputTokens: 7 },
  b: { inputTokens: 23, outputTokens: 13 },
} as const;

/**
 * A loopback model provider that logs every request and streams usage as JSON lines. The
 * `cutRequest`th request stops after its provisional usage until `cut()` closes its socket.
 */
export async function startModelProvider(options: {
  apiKey: string;
  output: string;
  cutRequest?: number;
}) {
  const requests: { call: ModelCall; prompt: string }[] = [];
  let held: ServerResponse | undefined;
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8').on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      if (request.headers.authorization !== `Bearer ${options.apiKey}`) {
        response.writeHead(401).end();
        return;
      }
      const { call, prompt } = JSON.parse(body) as (typeof requests)[number];
      requests.push({ call, prompt });
      response.writeHead(200, { 'content-type': 'application/x-ndjson' });
      const usage = modelUsage[call];
      response.write(
        JSON.stringify({ type: 'usage', ...usage, outputTokens: 1 }) + '\n',
      );
      if (requests.length === options.cutRequest) {
        held = response;
        return;
      }
      response.end(
        JSON.stringify({ type: 'done', text: options.output, ...usage }) + '\n',
      );
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    url: `http://127.0.0.1:${address.port}/model`,
    requests,
    cut() {
      assert.ok(held, 'no stream is held open');
      held.destroy();
      held = undefined;
    },
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

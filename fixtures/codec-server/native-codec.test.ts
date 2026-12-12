import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { bytesToBase64 } from 'sempiternal-web';
import { createHttpCodec } from 'sempiternal-web/codecs';
import {
  connectTemporal,
  createRemotePayloadCodec,
} from 'sempiternal-web/server';
import { z } from 'zod';
import {
  operatorEntry,
  toolkitExecutable,
} from '../../tooling/temporal-server.ts';

const execute = promisify(execFile);
const readiness = z.object({
  address: z.string(),
  codecUrl: z.url().optional(),
  uiUrl: z.url().optional(),
});

async function launch(binary: string, arguments_: string[]) {
  const child = spawn(
    process.execPath,
    [operatorEntry, ...arguments_, '--shutdown-on-stdin-close'],
    {
      env: { ...process.env, TEMPORAL_NATIVE_EXECUTABLE: binary },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    diagnostics = (diagnostics + chunk).slice(-8192);
  });
  const exit = once(child, 'close');
  const output = createInterface({ input: child.stdout });
  const close = async () => {
    child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0, diagnostics);
  };
  try {
    const [line] = await Promise.race([
      once(output, 'line', { signal: AbortSignal.timeout(20_000) }),
      exit.then(() => {
        throw new Error(`Server exited before readiness: ${diagnostics}`);
      }),
    ]);
    return {
      ...readiness.parse(JSON.parse(line)),
      [Symbol.asyncDispose]: close,
    };
  } catch (error) {
    child.stdin.destroy();
    await Promise.allSettled([exit]);
    throw error;
  } finally {
    output.close();
  }
}

test('native Codec Server works alone and alongside a Temporal server without OIDC', async () => {
  const binary = await toolkitExecutable();
  const directory = await mkdtemp(join(tmpdir(), 'toolkit-codec-'));
  try {
    const key = join(directory, 'key');
    await writeFile(key, randomBytes(32), { mode: 0o600 });
    await using standalone = await launch(binary, [
      'codec',
      'start',
      '--port',
      '0',
      '--key-file',
      key,
      '--allow-origin',
      'http://127.0.0.1:8233',
    ]);
    const request = (
      method: string,
      path: string,
      origin?: string,
      body?: unknown,
    ) =>
      fetch(standalone.address + path, {
        method,
        headers: {
          ...(origin ? { origin } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const accepted = await request(
      'OPTIONS',
      '/decode',
      'http://127.0.0.1:8233',
    );
    assert.equal(accepted.status, 204);
    assert.equal(
      accepted.headers.get('access-control-allow-origin'),
      'http://127.0.0.1:8233',
    );
    assert.equal(
      (await request('OPTIONS', '/decode', 'https://untrusted.example')).status,
      403,
    );
    assert.equal((await request('POST', '/encode', undefined, {})).status, 400);
    assert.deepEqual(
      await (
        await request('POST', '/encode', undefined, { payloads: [] })
      ).json(),
      { payloads: [] },
    );
    assert.equal((await request('GET', '/encode')).status, 405);

    const portReservation = createServer();
    const listening = once(portReservation, 'listening');
    portReservation.listen(0, '127.0.0.1');
    await listening;
    const reservation = portReservation.address();
    assert.ok(reservation && typeof reservation !== 'string');
    const released = once(portReservation, 'close');
    portReservation.close();
    await released;
    let combinedCodec: string | undefined;
    {
      await using combined = await launch(binary, [
        'server',
        'start',
        '--port',
        '0',
        '--ui-port',
        String(reservation.port),
        '--codec-key-file',
        key,
        '--codec-port',
        '0',
      ]);
      combinedCodec = combined.codecUrl;
      assert.ok(combinedCodec && combinedCodec !== standalone.address);
      assert.ok(combined.uiUrl);
      // The Temporal UI decodes on the server, so the codec it was given shows in its own
      // doctor: the codec check runs (it is skipped when the app has no codec).
      const page = await fetch(`${combined.uiUrl}/connections`);
      assert.equal(page.status, 200);
      const session = page.headers
        .getSetCookie()
        .map((entry) => entry.split(';', 1)[0] ?? '')
        .find((entry) => entry.startsWith('temporal-ui-session='));
      assert.ok(session);
      const doctor = z
        .object({
          ok: z.literal(true),
          data: z.object({
            checks: z.object({
              auth: z.object({ status: z.string() }),
              codec: z.object({ status: z.string() }),
            }),
          }),
        })
        .parse(
          await (
            await fetch(`${combined.uiUrl}/temporal/local`, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                origin: combined.uiUrl,
                cookie: session,
              },
              body: JSON.stringify({
                version: 1,
                operation: 'connection.doctor',
                context: {
                  connectionId: 'local',
                  authorizationKey: session.slice(
                    'temporal-ui-session='.length,
                  ),
                },
                input: { namespace: 'default' },
              }),
            })
          ).json(),
        );
      assert.equal(doctor.data.checks.codec.status, 'pass');
      const uiPreflight = await fetch(`${combinedCodec}/decode`, {
        method: 'OPTIONS',
        headers: { origin: combined.uiUrl },
      });
      assert.equal(uiPreflight.status, 204);
      assert.equal(
        uiPreflight.headers.get('access-control-allow-origin'),
        combined.uiUrl,
      );
      const provenance = {
        configurationId: 'native-aes-gcm',
        mode: 'server-http' as const,
        context: {
          connectionId: 'local',
          authorizationKey: 'local',
          namespace: 'default',
        },
      };
      const encoder = createHttpCodec({
        endpoint: standalone.address,
        provenance,
      });
      const decoder = createHttpCodec({ endpoint: combinedCodec, provenance });
      const text = (value: string) =>
        bytesToBase64(new TextEncoder().encode(value));
      const payload = {
        metadata: { encoding: text('json/plain'), name: text('fixture') },
        data: text('"clear"'),
      };
      const [encrypted] = await encoder.encode([payload]);
      assert.ok(encrypted?.data && encrypted.data !== payload.data);
      assert.deepEqual(await decoder.decode([encrypted, payload]), [
        payload,
        payload,
      ]);
      const [second] = await encoder.encode([payload]);
      assert.ok(second?.data !== encrypted.data);
      const damaged = Buffer.from(encrypted.data, 'base64');
      damaged[0] = (damaged[0] ?? 0) ^ 1;
      await assert.rejects(
        decoder.decode([{ ...encrypted, data: damaged.toString('base64') }]),
      );

      const workflowId = randomUUID();
      const { stdout } = await execute(process.execPath, [
        operatorEntry,
        'workflow',
        'start',
        '--address',
        combined.address,
        '--output',
        'json',
        '--receipt-directory',
        join(directory, 'receipts'),
        '--input',
        JSON.stringify({
          namespace: 'default',
          workflowId,
          workflowType: 'probeWorkflow',
          taskQueue: 'codec-test',
          requestId: randomUUID(),
          arguments: { encoding: 'wire', payloads: [encrypted] },
        }),
      ]);
      const result = z
        .object({
          data: z.object({ execution: z.object({ runId: z.string() }) }),
        })
        .parse(JSON.parse(stdout));
      const connection = await connectTemporal({ address: combined.address });
      try {
        const { history } =
          await connection.client.workflowService.getWorkflowExecutionHistory({
            namespace: 'default',
            execution: { workflowId, runId: result.data.execution.runId },
          });
        const [stored] =
          history?.events?.[0]?.workflowExecutionStartedEventAttributes?.input
            ?.payloads ?? [];
        assert.equal(
          Buffer.from(stored?.data ?? []).toString('base64'),
          encrypted.data,
        );
        assert.equal(
          Buffer.from(stored?.metadata?.encoding ?? []).toString(),
          'binary/toolkit-aes-gcm',
        );
        assert.ok(stored);
        const [decoded] = await createRemotePayloadCodec(decoder).decode([
          stored,
        ]);
        assert.equal(Buffer.from(decoded?.data ?? []).toString(), '"clear"');
      } finally {
        await connection.close();
      }
    }
    await assert.rejects(fetch(`${combinedCodec}/healthz`));
    assert.equal((await request('GET', '/healthz')).status, 204);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the CLI can load a custom SDK Payload Codec module', async () => {
  const binary = await toolkitExecutable();
  const directory = await mkdtemp(join(tmpdir(), 'toolkit-codec-module-'));
  try {
    const module = join(directory, 'fixture.mjs');
    await writeFile(
      module,
      `
      import { gzipSync, gunzipSync } from 'node:zlib';
      export default {
        codec: {
          encode: async (payloads) => payloads.map((payload) => ({ ...payload, data: gzipSync(payload.data) })),
          decode: async (payloads) => payloads.map((payload) => ({ ...payload, data: gunzipSync(payload.data) })),
        },
      };
    `,
    );
    let endpoint: string;
    {
      await using server = await launch(binary, [
        'codec',
        'start',
        '--module',
        module,
        '--port',
        '0',
      ]);
      endpoint = server.address;
      const client = createHttpCodec({
        endpoint,
        provenance: {
          configurationId: 'native-module',
          mode: 'server-http',
          context: {
            connectionId: 'local',
            authorizationKey: 'local',
            namespace: 'default',
          },
        },
      });
      const payload = {
        data: bytesToBase64(new TextEncoder().encode('module fixture')),
      };
      const [encoded] = await client.encode([payload]);
      assert.ok(encoded?.data && encoded.data !== payload.data);
      assert.deepEqual(await client.decode([encoded]), [payload]);
    }
    await assert.rejects(fetch(`${endpoint}/healthz`));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { uiFlags } from '../src/operator-flags.js';
import {
  defaultUiEntries,
  launchUi,
  resolveUiEntry,
  uiEntryVariable,
} from '../src/ui-launcher.js';

const executable = fileURLToPath(
  new URL('../dist/operator-cli.js', import.meta.url),
);

// A stand-in for the native server: records the configuration it receives on stdin, prints a ready
// line, and runs until stdin closes, as the real binary does.
const fakeNative = `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const newline = buffer.indexOf('\\n');
  if (newline === -1) return;
  appendFileSync(process.env.FAKE_NATIVE_RECORD, buffer.slice(0, newline));
  buffer = '';
  process.stdout.write(JSON.stringify({ address: '127.0.0.1:7999', namespaces: ['default', 'other'] }) + '\\n');
});
process.stdin.on('end', () => process.exit(0));
`;

// A stand-in for the built app: records what the launcher gave it, serves 200s on PORT, prints
// adapter-node's ready line, and leaves on SIGTERM.
const fakeUi = `import { writeFileSync, readFileSync, appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
const record = process.env.FAKE_UI_RECORD;
writeFileSync(record, JSON.stringify({
  HOST: process.env.HOST,
  PORT: process.env.PORT,
  ORIGIN: process.env.ORIGIN,
  TEMPORAL_UI_OIDC_CONFIG: process.env.TEMPORAL_UI_OIDC_CONFIG,
  TEMPORAL_UI_STDIN_LIFETIME: process.env.TEMPORAL_UI_STDIN_LIFETIME,
  profiles: JSON.parse(readFileSync(process.env.TEMPORAL_UI_PROFILES_FILE, 'utf8')),
}));
const server = createServer((_, response) => response.end('ok'));
server.listen(Number(process.env.PORT), process.env.HOST, () => {
  console.log('Listening on http://127.0.0.1:' + server.address().port);
  if (process.env.FAKE_UI_DIE_AFTER_READY) setTimeout(() => process.kill(process.pid, 'SIGKILL'), 200);
});
process.on('SIGTERM', () => {
  appendFileSync(record + '.stopped', 'SIGTERM');
  server.close(() => process.exit(0));
});
`;

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

function fixtures() {
  const directory = mkdtempSync(join(tmpdir(), 'temporal-ui-launcher-'));
  const native = join(directory, 'temporal-server');
  writeFileSync(native, fakeNative);
  chmodSync(native, 0o755);
  const ui = join(directory, 'fake-ui.mjs');
  writeFileSync(ui, fakeUi);
  return {
    directory,
    native,
    ui,
    nativeRecord: join(directory, 'native.json'),
    uiRecord: join(directory, 'ui.json'),
    [Symbol.dispose]() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

/** Starts the CLI and resolves with its first stdout line, parsed. */
async function startCli(args: string[], environment: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [executable, ...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...environment },
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  const lines = createInterface({ input: child.stdout });
  const [line] = (await Promise.race([
    once(lines, 'line'),
    once(child, 'exit').then(([code]) => {
      throw new Error(
        `CLI exited with ${code} before its ready line:\n${stderr}`,
      );
    }),
  ])) as [string];
  return { child, ready: JSON.parse(line) as Record<string, unknown> };
}

test('server start --ui hands the UI, its OIDC file and codec to the launcher, not the native child', async () => {
  using files = fixtures();
  const oidc = join(files.directory, 'oidc.yaml');
  writeFileSync(oidc, 'providerUrl: https://issuer.example\n');
  const uiPort = await freePort();
  const { child, ready } = await startCli(
    [
      'server',
      'start',
      '--port',
      '7999',
      '--ui-port',
      String(uiPort),
      '--ui-oidc-config',
      oidc,
      '--ui-codec-endpoint',
      'https://codec.example',
      '--native-executable',
      files.native,
    ],
    {
      FAKE_NATIVE_RECORD: files.nativeRecord,
      FAKE_UI_RECORD: files.uiRecord,
      [uiEntryVariable]: files.ui,
    },
  );
  try {
    const native = JSON.parse(readFileSync(files.nativeRecord, 'utf8'));
    assert.deepEqual(
      Object.keys(native).filter((key) => /^ui/i.test(key)),
      [],
    );

    assert.equal(ready.uiUrl, `http://127.0.0.1:${uiPort}`);
    assert.equal(ready.address, '127.0.0.1:7999');
    assert.equal((await fetch(`${ready.uiUrl}/connections`)).status, 200);

    const ui = JSON.parse(readFileSync(files.uiRecord, 'utf8'));
    assert.equal(ui.HOST, '127.0.0.1');
    assert.equal(ui.PORT, String(uiPort));
    assert.equal(ui.ORIGIN, `http://127.0.0.1:${uiPort}`);
    assert.equal(ui.TEMPORAL_UI_OIDC_CONFIG, oidc);
    assert.equal(ui.TEMPORAL_UI_STDIN_LIFETIME, '1');
    assert.deepEqual(ui.profiles, {
      profiles: {
        local: {
          address: '127.0.0.1:7999',
          namespace: 'default',
          codecEndpoint: 'https://codec.example',
        },
      },
    });
  } finally {
    child.kill('SIGINT');
    await once(child, 'exit');
  }
  assert.equal(readFileSync(files.uiRecord + '.stopped', 'utf8'), 'SIGTERM');
});

test('an accompanying codec allows the UI origin and reaches the launcher as its codec endpoint', async () => {
  using files = fixtures();
  const key = join(files.directory, 'codec.key');
  writeFileSync(key, randomBytes(32), { mode: 0o600 });
  const uiPort = await freePort();
  const { child, ready } = await startCli(
    [
      'server',
      'start',
      '--port',
      '7999',
      '--ui-port',
      String(uiPort),
      '--codec-key-file',
      key,
      '--native-executable',
      files.native,
    ],
    {
      FAKE_NATIVE_RECORD: files.nativeRecord,
      FAKE_UI_RECORD: files.uiRecord,
      [uiEntryVariable]: files.ui,
    },
  );
  try {
    const codecUrl = ready.codecUrl as string;
    assert.match(codecUrl, /^http:\/\/127\.0\.0\.1:\d+/);
    const ui = JSON.parse(readFileSync(files.uiRecord, 'utf8'));
    assert.equal(ui.profiles.profiles.local.codecEndpoint, codecUrl);
    const uiOrigin = `http://127.0.0.1:${uiPort}`;
    const allowed = await fetch(`${codecUrl}/decode`, {
      method: 'OPTIONS',
      headers: { origin: uiOrigin },
    });
    assert.equal(allowed.headers.get('access-control-allow-origin'), uiOrigin);
    const other = await fetch(`${codecUrl}/decode`, {
      method: 'OPTIONS',
      headers: { origin: 'http://127.0.0.1:1' },
    });
    assert.equal(other.status, 403);
  } finally {
    child.kill('SIGINT');
    await once(child, 'exit');
  }
});

test('ui start passes address, namespace and TLS to the app as one profile and prints uiUrl', async () => {
  using files = fixtures();
  const port = await freePort();
  const { child, ready } = await startCli(
    [
      'ui',
      'start',
      '--address',
      'temporal.example:7233',
      '--namespace',
      'orders',
      '--port',
      String(port),
      '--tls-ca-path',
      'certificates/ca.pem',
      '--tls-cert-path',
      '/certificates/client.pem',
      '--tls-key-path',
      '/certificates/client.key',
      '--oidc-config',
      '/settings/oidc.yaml',
    ],
    { FAKE_UI_RECORD: files.uiRecord, [uiEntryVariable]: files.ui },
  );
  try {
    assert.deepEqual(ready, { uiUrl: `http://127.0.0.1:${port}` });
    const ui = JSON.parse(readFileSync(files.uiRecord, 'utf8'));
    assert.equal(ui.TEMPORAL_UI_OIDC_CONFIG, '/settings/oidc.yaml');
    assert.deepEqual(ui.profiles.profiles.local, {
      address: 'temporal.example:7233',
      namespace: 'orders',
      tls: true,
      // A relative path is the caller's, so the profile in a temporary directory holds it absolute.
      tlsCaPath: resolve('certificates/ca.pem'),
      tlsCertPath: '/certificates/client.pem',
      tlsKeyPath: '/certificates/client.key',
      tlsServerName: 'temporal.example',
    });
  } finally {
    child.kill('SIGTERM');
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
  }
});

test('ui start --help documents every flag', async () => {
  const child = spawn(process.execPath, [executable, 'ui', 'start', '--help']);
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    output += chunk;
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
  for (const flag of Object.keys(uiFlags))
    assert.match(output, new RegExp(`--${flag}\\b`), `--${flag} is documented`);
});

test('a missing built entry names TEMPORAL_UI_ENTRY and the expected path', async () => {
  assert.throws(
    () => resolveUiEntry(undefined, {}, ['/nowhere/ui/index.js']),
    (error: Error) =>
      error.message.includes(uiEntryVariable) &&
      error.message.includes('/nowhere/ui/index.js'),
  );
  assert.throws(
    () =>
      resolveUiEntry(undefined, {
        [uiEntryVariable]: '/nowhere/build/index.js',
      }),
    (error: Error) =>
      error.message.includes(uiEntryVariable) &&
      error.message.includes('/nowhere/build/index.js'),
  );
  await assert.rejects(
    launchUi({
      port: 0,
      connection: { address: '127.0.0.1:1' },
      entry: '/nowhere/index.js',
    }),
    /\/nowhere\/index\.js/,
  );
});

test('the built app serves its pages and ends when the launcher closes its stdin', async () => {
  assert.ok(
    defaultUiEntries().some((entry) => existsSync(entry)),
    'Build the Temporal UI first: pnpm --filter temporal-ui run build',
  );
  const ui = await launchUi({
    port: 0,
    connection: { address: '127.0.0.1:1', namespace: 'default' },
  });
  try {
    assert.match(ui.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(`${ui.url}/connections`)).status, 200);
    const exited = once(ui.child, 'exit');
    // A CLI that is killed outright closes this pipe; nothing else tells the app.
    ui.child.stdin!.end();
    const [code] = await exited;
    assert.equal(code, 0);
  } finally {
    await ui.close();
  }
});

// A hang here is the defect: a resumed stdin pipe that holds the app open after SIGTERM, so the app
// waits for the CLI to close the pipe while the CLI waits for the app to exit.
test(
  'the built app exits on SIGTERM while the launcher still holds its stdin',
  { timeout: 60_000 },
  async () => {
    const ui = await launchUi({
      port: 0,
      connection: { address: '127.0.0.1:1', namespace: 'default' },
    });
    assert.equal((await fetch(`${ui.url}/connections`)).status, 200);
    assert.equal(await ui.close(), 0);
  },
);

test('server start stops with a failure when its UI dies after the ready line', async () => {
  using files = fixtures();
  const uiPort = await freePort();
  const { child, ready } = await startCli(
    [
      'server',
      'start',
      '--port',
      '7999',
      '--ui-port',
      String(uiPort),
      '--native-executable',
      files.native,
    ],
    {
      FAKE_NATIVE_RECORD: files.nativeRecord,
      FAKE_UI_RECORD: files.uiRecord,
      FAKE_UI_DIE_AFTER_READY: '1',
      [uiEntryVariable]: files.ui,
    },
  );
  assert.equal(ready.uiUrl, `http://127.0.0.1:${uiPort}`);
  const [code] = await once(child, 'exit');
  assert.notEqual(code, 0);
});

test('ui start exits with a failure when the app is killed', async () => {
  using files = fixtures();
  const { child } = await startCli(
    ['ui', 'start', '--port', String(await freePort())],
    {
      FAKE_UI_RECORD: files.uiRecord,
      FAKE_UI_DIE_AFTER_READY: '1',
      [uiEntryVariable]: files.ui,
    },
  );
  const [code] = await once(child, 'exit');
  assert.notEqual(code, 0);
});

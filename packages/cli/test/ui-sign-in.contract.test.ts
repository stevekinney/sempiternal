// The Temporal UI's sign-in routes, through the CLI that launches the built app, against the
// repository's OIDC fixture provider. Temporal itself is unreachable here (127.0.0.1:1): a signed-in
// gateway call gets past authentication and fails at the connection, which is what tells it apart
// from a signed-out one.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  authorizationRedirect,
  startOidcFixture,
} from '../../../fixtures/oidc/provider.js';

const executable = fileURLToPath(
  new URL('../dist/operator-cli.js', import.meta.url),
);

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

function startUi(
  port: number,
  oidcConfig: string,
  extra: readonly string[] = [],
) {
  const child = spawn(
    process.execPath,
    [
      executable,
      'ui',
      'start',
      '--address',
      '127.0.0.1:1',
      '--namespace',
      'default',
      '--port',
      String(port),
      '--oidc-config',
      oidcConfig,
      '--shutdown-on-stdin-close',
      ...extra,
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  return { child, stderr: () => stderr };
}

class CookieJar {
  readonly cookies = new Map<string, string>();
  keep(response: Response) {
    for (const entry of response.headers.getSetCookie()) {
      const first = entry.split(';', 1)[0] ?? '';
      const separator = first.indexOf('=');
      if (separator > 0)
        this.cookies.set(first.slice(0, separator), first.slice(separator + 1));
    }
  }
  header() {
    return [...this.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }
}

test('a signed-out page goes to the provider, a forged state is refused, and a real sign-in reaches the gateway', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'temporal-ui-sign-in-'));
  const port = await freePort();
  const base = new URL(`http://127.0.0.1:${port}/`);
  const callback = new URL('/auth/sso/callback', base);
  const fixture = await startOidcFixture({
    webRedirect: callback,
    webSecret: 'fixture-secret',
    temporalNamespace: 'default',
  });
  const configuration = join(directory, 'oidc.yaml');
  writeFileSync(
    configuration,
    `providerUrl: ${fixture.issuer.href}\nclientId: ${fixture.webClientId}\nclientSecret: fixture-secret\nscopes: [offline_access, temporal]\n`,
    { mode: 0o600 },
  );
  const { child, stderr } = startUi(port, configuration);
  const exited = once(child, 'close');
  try {
    const [line] = (await Promise.race([
      once(createInterface({ input: child.stdout }), 'line'),
      exited.then(([code]) => {
        throw new Error(`ui start exited with ${code}:\n${stderr()}`);
      }),
    ])) as [string];
    assert.deepEqual(JSON.parse(line), { uiUrl: base.origin });

    const gateway = (jar: CookieJar, key: string) =>
      fetch(new URL('/temporal/local', base), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: base.origin,
          cookie: jar.header(),
        },
        body: JSON.stringify({
          version: 1,
          operation: 'namespace.list',
          context: { connectionId: 'local', authorizationKey: key },
          input: {},
        }),
      }).then(
        async (response) =>
          (await response.json()) as { ok: boolean; error?: { code: string } },
      );

    // Signed out: a page goes to sign-in, and the gateway refuses.
    const page = await fetch(new URL('/connections', base), {
      redirect: 'manual',
    });
    assert.equal(page.status, 303);
    assert.equal(
      page.headers.get('location'),
      '/auth/sso?returnUrl=%2Fconnections',
    );
    const stranger = new CookieJar();
    stranger.cookies.set('temporal-ui-session', 'never-signed-in');
    assert.equal(
      (await gateway(stranger, 'never-signed-in')).error?.code,
      'UNAUTHENTICATED',
    );

    const jar = new CookieJar();
    const start = await fetch(new URL(page.headers.get('location')!, base), {
      redirect: 'manual',
    });
    assert.equal(start.status, 302);
    jar.keep(start);
    assert.ok(jar.cookies.get('temporal-ui-oidc-state'));
    const authorization = new URL(start.headers.get('location')!);
    assert.equal(authorization.origin, fixture.issuer.origin);
    assert.equal(
      authorization.searchParams.get('code_challenge_method'),
      'S256',
    );
    assert.equal(
      authorization.searchParams.get('state'),
      jar.cookies.get('temporal-ui-oidc-state'),
    );
    const back = await authorizationRedirect(
      authorization,
      callback,
      jar.cookies,
    );

    // A callback carrying a state the browser did not start signs nobody in.
    const forged = new URL(back);
    forged.searchParams.set('state', 'forged');
    const refused = await fetch(forged, {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    assert.equal(refused.status, 400);
    assert.ok(
      !refused.headers
        .getSetCookie()
        .some((entry) => entry.startsWith('temporal-ui-session=')),
    );

    // The genuine callback issues the session and moves on to the return path.
    const signedIn = await fetch(back, {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    assert.equal(signedIn.status, 200);
    assert.match(await signedIn.text(), /url=\/connections"/);
    jar.keep(signedIn);
    const key = jar.cookies.get('temporal-ui-session');
    assert.ok(key);
    const after = await fetch(new URL('/connections', base), {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    assert.equal(after.status, 200);
    // Past authentication: the call is dispatched and fails only because Temporal is unreachable.
    const reached = await gateway(jar, key);
    assert.equal(reached.ok, false);
    assert.notEqual(reached.error?.code, 'UNAUTHENTICATED');
  } finally {
    child.stdin.end();
    await exited;
    await fixture.close();
    rmSync(directory, { recursive: true, force: true });
  }
  assert.deepEqual(await exited, [0, null]);
});

test('an invalid OIDC file stops ui start before its ready line', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'temporal-ui-bad-oidc-'));
  try {
    const configuration = join(directory, 'oidc.yaml');
    writeFileSync(
      configuration,
      'providerUrl: http://issuer.example\nclientId: ui\n',
    );
    const { child, stderr } = startUi(await freePort(), configuration);
    child.stdin.end();
    const lines: string[] = [];
    createInterface({ input: child.stdout }).on('line', (line) =>
      lines.push(line),
    );
    const [code] = await once(child, 'close');
    assert.notEqual(code, 0);
    assert.deepEqual(lines, []);
    assert.match(stderr(), /OIDC requires a provider URL and client ID/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** The attributes of the `name` cookie in a response's `Set-Cookie` headers, lowercased. */
function cookieAttributes(response: Response, name: string): string[] {
  const entry = response.headers
    .getSetCookie()
    .find((candidate) => candidate.startsWith(`${name}=`));
  assert.ok(entry, `${name} is set`);
  return entry
    .split(';')
    .slice(1)
    .map((attribute) => attribute.trim().toLowerCase());
}

test('behind https ingress, --public-origin puts the callback and secure cookies on the public origin', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'temporal-ui-public-origin-'));
  const port = await freePort();
  const base = new URL(`http://127.0.0.1:${port}/`);
  const publicOrigin = new URL('https://temporal.example.test/');
  const callback = new URL('/auth/sso/callback', publicOrigin);
  // Ingress terminates TLS on the public origin and forwards the same path to the loopback port.
  const throughIngress = (url: URL) =>
    new URL(`${url.pathname}${url.search}`, base);
  // The fixture provider accepts only this redirect URI, so a loopback one would be refused.
  const fixture = await startOidcFixture({
    webRedirect: callback,
    webSecret: 'fixture-secret',
    temporalNamespace: 'default',
  });
  const configuration = join(directory, 'oidc.yaml');
  writeFileSync(
    configuration,
    `providerUrl: ${fixture.issuer.href}\nclientId: ${fixture.webClientId}\nclientSecret: fixture-secret\nscopes: [offline_access, temporal]\ncallbackUrl: ${callback.href}\n`,
    { mode: 0o600 },
  );
  const { child, stderr } = startUi(port, configuration, [
    '--public-origin',
    publicOrigin.origin,
  ]);
  const exited = once(child, 'close');
  try {
    const [line] = (await Promise.race([
      once(createInterface({ input: child.stdout }), 'line'),
      exited.then(([code]) => {
        throw new Error(`ui start exited with ${code}:\n${stderr()}`);
      }),
    ])) as [string];
    // The process still listens on loopback, where the ingress forwards to.
    assert.deepEqual(JSON.parse(line), { uiUrl: base.origin });

    const jar = new CookieJar();
    const start = await fetch(
      new URL('/auth/sso?returnUrl=%2Fconnections', base),
      { redirect: 'manual' },
    );
    assert.equal(start.status, 302);
    jar.keep(start);
    const stateCookie = cookieAttributes(start, 'temporal-ui-oidc-state');
    assert.ok(stateCookie.includes('secure'), stateCookie.join('; '));
    assert.ok(stateCookie.includes('samesite=lax'), stateCookie.join('; '));
    const authorization = new URL(start.headers.get('location')!);
    assert.equal(authorization.searchParams.get('redirect_uri'), callback.href);

    const back = await authorizationRedirect(
      authorization,
      callback,
      jar.cookies,
    );
    assert.equal(back.origin, publicOrigin.origin);
    const signedIn = await fetch(throughIngress(back), {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    assert.equal(signedIn.status, 200, await signedIn.clone().text());
    assert.match(await signedIn.text(), /url=\/connections"/);
    const sessionCookie = cookieAttributes(signedIn, 'temporal-ui-session');
    assert.ok(sessionCookie.includes('secure'), sessionCookie.join('; '));
    assert.ok(
      sessionCookie.includes('samesite=strict'),
      sessionCookie.join('; '),
    );
    jar.keep(signedIn);
    const key = jar.cookies.get('temporal-ui-session');
    assert.ok(key);

    const after = await fetch(
      throughIngress(new URL('/connections', publicOrigin)),
      {
        redirect: 'manual',
        headers: { cookie: jar.header() },
      },
    );
    assert.equal(after.status, 200);
    // A gateway call from a page on the public origin gets past authentication and fails only
    // because Temporal is unreachable.
    const reached = (await (
      await fetch(new URL('/temporal/local', base), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: publicOrigin.origin,
          cookie: jar.header(),
        },
        body: JSON.stringify({
          version: 1,
          operation: 'namespace.list',
          context: { connectionId: 'local', authorizationKey: key },
          input: {},
        }),
      })
    ).json()) as { ok: boolean; error?: { code: string } };
    assert.equal(reached.ok, false);
    assert.notEqual(reached.error?.code, 'UNAUTHENTICATED');
  } finally {
    child.stdin.end();
    await exited;
    await fixture.close();
    rmSync(directory, { recursive: true, force: true });
  }
  assert.deepEqual(await exited, [0, null]);
});

for (const [name, refused] of [
  ['plain http', 'http://temporal.example.test'],
  ['a path', 'https://temporal.example.test/temporal'],
] as const)
  test(`a public origin with ${name} stops ui start before its ready line`, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'temporal-ui-bad-origin-'));
    try {
      const configuration = join(directory, 'oidc.yaml');
      writeFileSync(
        configuration,
        'providerUrl: https://issuer.example\nclientId: ui\n',
      );
      const { child, stderr } = startUi(await freePort(), configuration, [
        '--public-origin',
        refused,
      ]);
      child.stdin.end();
      const lines: string[] = [];
      createInterface({ input: child.stdout }).on('line', (line) =>
        lines.push(line),
      );
      const [code] = await once(child, 'close');
      assert.notEqual(code, 0);
      assert.deepEqual(lines, []);
      assert.match(stderr(), /--public-origin must be an https origin/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

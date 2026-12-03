import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import {
  loadOidcConfiguration,
  maximumOidcFileBytes,
} from '../../src/lib/server/oidc/configuration.js';

const directory = mkdtempSync(join(tmpdir(), 'temporal-ui-oidc-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

let counter = 0;
function file(contents: string | Record<string, unknown>) {
  const path = join(directory, `oidc-${counter++}.yaml`);
  writeFileSync(
    path,
    typeof contents === 'string' ? contents : JSON.stringify(contents),
  );
  return path;
}

const valid = {
  providerUrl: 'https://issuer.example',
  clientId: 'temporal-ui',
};
const port = 8233;

describe('loading the OIDC file the way the Go UI does', () => {
  test('a minimal file loads, gains the openid scope and this app’s callback', async () => {
    await expect(loadOidcConfiguration(file(valid), port)).resolves.toEqual({
      providerUrl: 'https://issuer.example',
      issuerUrl: undefined,
      clientId: 'temporal-ui',
      clientSecret: undefined,
      scopes: ['openid'],
      callbackUrl: 'http://127.0.0.1:8233/auth/sso/callback',
      options: {},
      useIdTokenAsBearer: false,
    });
  });

  test('YAML is read, openid is prepended when absent and kept once when present', async () => {
    const yaml = file(
      'providerUrl: https://issuer.example\nclientId: ui\nscopes: [profile, email]\n',
    );
    expect((await loadOidcConfiguration(yaml, port)).scopes).toEqual([
      'openid',
      'profile',
      'email',
    ]);
    const present = file({ ...valid, scopes: ['email', 'openid'] });
    expect((await loadOidcConfiguration(present, port)).scopes).toEqual([
      'email',
      'openid',
    ]);
  });

  test('a missing file and a directory are refused', async () => {
    await expect(
      loadOidcConfiguration(join(directory, 'absent.yaml'), port),
    ).rejects.toThrow(/Could not read/);
    const folder = join(directory, 'a-directory');
    mkdirSync(folder);
    await expect(loadOidcConfiguration(folder, port)).rejects.toThrow(
      /Could not read/,
    );
  });

  test('a file over 64 KiB is refused, and one at exactly 64 KiB is read', async () => {
    const base = JSON.stringify(valid).slice(0, -1);
    const padded = (size: number) =>
      `${base},"label":"${'x'.repeat(size - base.length - 12)}"}`;
    expect(padded(maximumOidcFileBytes)).toHaveLength(maximumOidcFileBytes);
    await expect(
      loadOidcConfiguration(file(padded(maximumOidcFileBytes)), port),
    ).resolves.toMatchObject({ clientId: 'temporal-ui' });
    await expect(
      loadOidcConfiguration(file(padded(maximumOidcFileBytes + 1)), port),
    ).rejects.toThrow(/Invalid Temporal UI OIDC configuration file/);
  });

  test.each([
    ['plain http to a remote host', 'http://issuer.example'],
    ['a URL with credentials', 'https://user:secret@issuer.example'],
    ['a URL with a fragment', 'https://issuer.example/#fragment'],
    ['a name that only resolves to loopback', 'http://localhost:9000'],
    ['no provider at all', undefined],
  ])('a provider URL with %s is refused', async (_name, providerUrl) => {
    await expect(
      loadOidcConfiguration(file({ ...valid, providerUrl }), port),
    ).rejects.toThrow(/provider URL and client ID/);
  });

  test('loopback http is allowed for the provider, and then for the issuer', async () => {
    await expect(
      loadOidcConfiguration(
        file({
          ...valid,
          providerUrl: 'http://127.0.0.1:9000',
          issuerUrl: 'http://127.0.0.1:9000/issuer',
        }),
        port,
      ),
    ).resolves.toMatchObject({ issuerUrl: 'http://127.0.0.1:9000/issuer' });
    await expect(
      loadOidcConfiguration(
        file({ ...valid, providerUrl: 'http://[::1]:9000' }),
        port,
      ),
    ).resolves.toMatchObject({ providerUrl: 'http://[::1]:9000' });
  });

  test('a loopback http issuer is refused behind an https provider', async () => {
    await expect(
      loadOidcConfiguration(
        file({ ...valid, issuerUrl: 'http://127.0.0.1:9000' }),
        port,
      ),
    ).rejects.toThrow(/issuer URL/);
  });

  test('a missing client ID is refused', async () => {
    await expect(
      loadOidcConfiguration(
        file({ providerUrl: 'https://issuer.example' }),
        port,
      ),
    ).rejects.toThrow(/provider URL and client ID/);
  });

  test('a callback other than this app’s own is refused, and the exact one is accepted', async () => {
    await expect(
      loadOidcConfiguration(
        file({
          ...valid,
          callbackUrl: 'http://127.0.0.1:9999/auth/sso/callback',
        }),
        port,
      ),
    ).rejects.toThrow(
      'callback must be http://127.0.0.1:8233/auth/sso/callback',
    );
    await expect(
      loadOidcConfiguration(
        file({
          ...valid,
          callbackUrl: 'http://localhost:8233/auth/sso/callback',
        }),
        port,
      ),
    ).rejects.toThrow(/callback must be/);
    await expect(
      loadOidcConfiguration(
        file({
          ...valid,
          callbackUrl: 'http://127.0.0.1:8233/auth/sso/callback',
        }),
        port,
      ),
    ).resolves.toMatchObject({ clientId: 'temporal-ui' });
  });

  test('a file that is not YAML is refused', async () => {
    await expect(
      loadOidcConfiguration(file('providerUrl: [unclosed'), port),
    ).rejects.toThrow(/Invalid Temporal UI OIDC configuration file/);
  });
});

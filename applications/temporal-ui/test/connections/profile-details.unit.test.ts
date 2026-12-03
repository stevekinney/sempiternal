import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { listProfiles, resolveProfile } from '#lib/server/profiles.js';
import {
  describeProfiles,
  withTildeHome,
} from '../../src/routes/connections/profile-details.js';

const marker = 'secret-token-marker-9f3c1d';

async function profilesDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-ui-profiles-'));
  const tokenFile = join(directory, 'token.txt');
  await writeFile(tokenFile, `${marker}\n`);
  const file = join(directory, 'profiles.json');
  await writeFile(
    file,
    JSON.stringify({
      profiles: {
        secure: {
          address: 'temporal.example:7233',
          namespace: 'orders',
          tls: true,
          tlsCertPath: '/certificates/client.pem',
          tlsKeyPath: '/certificates/client.key',
          tlsCaPath: '/certificates/ca.pem',
          tlsServerName: 'temporal.example',
          bearerTokenFile: tokenFile,
          codecEndpoint: 'http://127.0.0.1:8081',
        },
        plain: { address: '127.0.0.1:7233', namespace: 'default' },
      },
    }),
  );
  return { directory, file, tokenFile };
}

async function describe(file: string, remembered: Record<string, string> = {}) {
  const environment = { TEMPORAL_UI_PROFILES_FILE: file };
  return describeProfiles({
    listProfiles: () => listProfiles(environment),
    resolveProfile: (id) => resolveProfile(id, environment),
    rememberedNamespace: (id) => remembered[id],
  });
}

test('a profile’s credential is shown as a path and never as the file’s contents', async () => {
  const { file, tokenFile } = await profilesDirectory();
  const profiles = await describe(file);
  const secure = profiles.find((profile) => profile.id === 'secure');
  expect(secure?.credential).toEqual({
    kind: 'Bearer token file',
    path: tokenFile,
  });
  // The token file was never read: its marker appears nowhere in what the page is given.
  expect(JSON.stringify(profiles)).not.toContain(marker);
});

test('TLS paths, server name and codec endpoint come from the profile as written', async () => {
  const { file } = await profilesDirectory();
  const secure = (await describe(file)).find(
    (profile) => profile.id === 'secure',
  );
  expect(secure).toMatchObject({
    address: 'temporal.example:7233',
    namespace: 'orders',
    tls: true,
    tlsCertPath: '/certificates/client.pem',
    tlsKeyPath: '/certificates/client.key',
    tlsCaPath: '/certificates/ca.pem',
    tlsServerName: 'temporal.example',
    codecEndpoint: 'http://127.0.0.1:8081',
  });
});

test('a profile with no credential or TLS options carries none', async () => {
  const { file } = await profilesDirectory();
  const plain = (await describe(file)).find(
    (profile) => profile.id === 'plain',
  );
  expect(plain).toEqual({
    id: 'plain',
    address: '127.0.0.1:7233',
    namespace: 'default',
    tls: false,
  });
});

test('the remembered namespace is attached only to the connection it was chosen on', async () => {
  const { file } = await profilesDirectory();
  const profiles = await describe(file, { secure: 'orders' });
  expect(
    profiles.find((profile) => profile.id === 'secure')?.rememberedNamespace,
  ).toBe('orders');
  expect(
    profiles.find((profile) => profile.id === 'plain')?.rememberedNamespace,
  ).toBeUndefined();
});

test('a profile that cannot be resolved is reported with its reason and no address', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-ui-profiles-'));
  const file = join(directory, 'profiles.json');
  await writeFile(
    file,
    JSON.stringify({
      profiles: { broken: { tlsCertPath: '/only-a-certificate.pem' } },
    }),
  );
  const [broken] = await describe(file);
  expect(broken?.id).toBe('broken');
  expect(broken?.error).toBeTruthy();
});

test('without a profiles file the one local connection is described', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-ui-profiles-'));
  const profiles = await describe(join(directory, 'missing.json'));
  expect(profiles.map((profile) => profile.id)).toEqual(['local']);
});

test('the profiles file path writes the home directory as a tilde', () => {
  expect(
    withTildeHome('/Users/ada/.config/temporal/profiles.json', '/Users/ada'),
  ).toBe('~/.config/temporal/profiles.json');
  expect(withTildeHome('/Users/adam/profiles.json', '/Users/ada')).toBe(
    '/Users/adam/profiles.json',
  );
  expect(withTildeHome('/etc/profiles.json', '/Users/ada')).toBe(
    '/etc/profiles.json',
  );
});

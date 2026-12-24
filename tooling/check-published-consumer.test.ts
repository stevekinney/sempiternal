import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertDeclarationsCheck,
  assertLockedIntegrity,
  assertRegistryOnly,
  publishedVersion,
} from './published-consumer.ts';

const lockfile = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      sempiternal-web:
        specifier: 1.2.3
        version: 1.2.3

packages:

  '@lostgradient/backchannel@0.5.0':
    resolution: {integrity: sha512-contract==}
    engines: {node: '>=24'}

  sempiternal-web@1.2.3:
    resolution: {integrity: sha512-web==}
    engines: {node: '>=24'}

snapshots:

  sempiternal-web@1.2.3:
    dependencies:
      '@lostgradient/backchannel': 0.5.0
`;

test('reads the release to verify, and refuses anything else', () => {
  assert.equal(publishedVersion([]), undefined);
  assert.equal(publishedVersion(['--published', '0.2.5']), '0.2.5');
  assert.equal(publishedVersion(['--published=1.0.0-rc.1']), '1.0.0-rc.1');
  for (const arguments_ of [
    ['--published'],
    ['--published', 'latest'],
    ['--published', '^0.2.5'],
    ['--published', 'file:../web.tgz'],
    ['--publish', '0.2.5'],
    ['0.2.5'],
  ])
    assert.throws(() => publishedVersion(arguments_), arguments_.join(' '));
});

test('fails unless the lockfile holds the integrity the registry reports', () => {
  assertLockedIntegrity(lockfile, 'sempiternal-web', '1.2.3', 'sha512-web==');
  assertLockedIntegrity(
    lockfile,
    '@lostgradient/backchannel',
    '0.5.0',
    'sha512-contract==',
  );
  assert.throws(
    () =>
      assertLockedIntegrity(
        lockfile,
        'sempiternal-web',
        '1.2.3',
        'sha512-other==',
      ),
    /sempiternal-web@1\.2\.3/,
  );
  // Another version's entry, or none, is not this release's.
  assert.throws(
    () =>
      assertLockedIntegrity(
        lockfile,
        'sempiternal-web',
        '1.2.4',
        'sha512-web==',
      ),
    /no lockfile integrity/,
  );
});

test('refuses a consumer with a local or workspace dependency', () => {
  const manifest = JSON.stringify({
    dependencies: { 'sempiternal-web': '1.2.3' },
  });
  assertRegistryOnly(manifest, lockfile);
  // A package whose name ends in one of the protocols is not a specifier.
  assertRegistryOnly(manifest, `${lockfile}      get-caller-file: 2.0.5\n`);
  for (const specifier of [
    'file:/tmp/sempiternal-web-1.2.3.tgz',
    'link:../web',
    'workspace:*',
  ]) {
    assert.throws(() =>
      assertRegistryOnly(
        JSON.stringify({ dependencies: { 'sempiternal-web': specifier } }),
        lockfile,
      ),
    );
    assert.throws(() =>
      assertRegistryOnly(
        manifest,
        lockfile.replace('specifier: 1.2.3', `specifier: ${specifier}`),
      ),
    );
  }
});

test('fails on a type error in a release declaration, not in another', () => {
  const releases = ['sempiternal-web', '@lostgradient/backchannel'];
  const diagnostic = (file: string) =>
    `${file}(3,5): error TS2416: Property is not assignable.\n  Types differ.\n`;
  const other = diagnostic(
    'node_modules/.pnpm/@temporalio+worker@1.26.0/node_modules/@temporalio/worker/lib/worker.d.ts',
  );
  assertDeclarationsCheck(0, '', releases);
  assertDeclarationsCheck(2, other, releases);
  for (const file of [
    'node_modules/sempiternal-web/dist/server/worker.d.ts',
    'node_modules/.pnpm/sempiternal-web@1.2.3/node_modules/sempiternal-web/dist/index.d.ts',
    'node_modules/.pnpm/@lostgradient+backchannel@0.5.0/node_modules/@lostgradient/backchannel/dist/index.d.ts',
  ])
    assert.throws(
      () => assertDeclarationsCheck(2, other + diagnostic(file), releases),
      /declarations of the release/,
      file,
    );
  // A compiler that failed without saying where has checked nothing.
  assert.throws(() => assertDeclarationsCheck(2, '', releases));
  assert.throws(() => assertDeclarationsCheck(null, other, releases));
});

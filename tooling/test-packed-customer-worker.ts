/**
 * Pack `sempiternal-web`, install the archive outside the workspace and run the
 * Worker conformance test there, so it can only see what a consumer gets.
 *
 * `--published <version>` installs that release from npm instead, type-checks the
 * test and runs it against the server package the release installed, without Go.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registry, releasePackages } from './packed-semantic-consumer.ts';
import {
  assertDeclarationsCheck,
  assertLockedIntegrity,
  assertRegistryOnly,
  publishedVersion,
} from './published-consumer.ts';
import { toolkitExecutable } from './temporal-server.ts';
import toolchain from './toolchain.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const test = 'fixtures/temporal/customer-worker-conformance.test.ts';
const sources = [
  test,
  'fixtures/temporal/customer-conformance-receiver.ts',
  'fixtures/temporal/customer-worker-enrollment.ts',
  'fixtures/temporal/customer-worker-workflow.ts',
  'documentation/examples/native-model-activity/recovery.ts',
];

const catalog = JSON.parse(
  execFileSync('pnpm', ['config', 'get', 'catalog', '--json'], {
    cwd: root,
    encoding: 'utf8',
  }),
) as Record<string, string>;
const published = publishedVersion(process.argv.slice(2));
// Only the packed run builds the server, so a published run needs no Go.
const built = published
  ? undefined
  : (process.env.TEMPORAL_NATIVE_EXECUTABLE ?? (await toolkitExecutable()));
const contract = { name: '@lostgradient/backchannel', version: '0.5.0' };
const fromRegistry = published ? [`--registry=${registry}`] : [];
const directory = mkdtempSync(join(tmpdir(), 'customer-conformance-'));
try {
  if (published)
    execFileSync(
      'npm',
      ['pack', `sempiternal-web@${published}`, ...fromRegistry],
      { cwd: directory, stdio: 'inherit' },
    );
  else
    execFileSync('pnpm', ['pack', '--pack-destination', directory], {
      cwd: join(root, 'packages', 'web'),
    });
  const [archive, ...others] = readdirSync(directory);
  assert.ok(
    archive?.endsWith('.tgz') && !others.length,
    'expected one archive',
  );
  const tarball = join(directory, String(archive));
  for (const source of sources)
    cpSync(join(root, source), join(directory, source));
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      packageManager: `pnpm@${toolchain.pnpm}`,
      dependencies: {
        'sempiternal-web': published ?? `file:${tarball}`,
        [contract.name]: contract.version,
        ...Object.fromEntries(
          ['client', 'common', 'worker', 'workflow'].map((name) => [
            `@temporalio/${name}`,
            catalog[`@temporalio/${name}`],
          ]),
        ),
      },
      ...(published && {
        devDependencies: {
          typescript: toolchain.typescript,
          '@types/node': catalog['@types/node'],
        },
      }),
    }),
  );
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  let settings = workspace.slice(workspace.indexOf('allowBuilds:'));
  if (published) {
    // A release is checked minutes after it publishes, inside pnpm's default minimum age.
    const excluded = 'minimumReleaseAgeExclude:\n';
    assert.ok(settings.includes(excluded));
    settings = settings.replace(
      excluded,
      excluded + releasePackages.map((name) => `  - ${name}\n`).join(''),
    );
  }
  writeFileSync(join(directory, 'pnpm-workspace.yaml'), settings);
  execFileSync('pnpm', ['install', ...fromRegistry], {
    cwd: directory,
    stdio: 'inherit',
  });
  const executable =
    built ?? verifyPublished(directory, String(published), tarball);
  // Run directly, because `node --test` reads arguments as more test files.
  const { status } = spawnSync(process.execPath, [test, executable, tarball], {
    cwd: directory,
    stdio: 'inherit',
  });
  process.exitCode = status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
  assert.equal(existsSync(directory), false);
}

/**
 * Print what the registry install resolved, check it against the registry, type-check
 * the test against it and return the server binary the release installed.
 */
function verifyPublished(directory: string, version: string, tarball: string) {
  const read = (path: string) => readFileSync(path, 'utf8');
  const lockfile = read(join(directory, 'pnpm-lock.yaml'));
  assertRegistryOnly(read(join(directory, 'package.json')), lockfile);
  execFileSync('pnpm', ['list', '--depth', 'Infinity'], {
    cwd: directory,
    stdio: 'inherit',
  });

  // pnpm does not expose the server package to the consumer, so resolve it from the web package.
  const web = realpathSync(
    createRequire(join(directory, 'package.json')).resolve(
      'sempiternal-web/testing/server',
    ),
  );
  const server = `temporal-server-${process.platform}-${process.arch}`;
  const binary = realpathSync(
    createRequire(web).resolve(`${server}/bin/temporal-server`),
  );
  assert.ok(binary.startsWith(realpathSync(directory) + sep), binary);
  const manifest = (path: string) =>
    JSON.parse(read(join(path, 'package.json'))) as {
      name: string;
      version: string;
    };
  const releases = [
    { name: 'sempiternal-web', version, root: dirname(dirname(web)) },
    { ...contract, root: join(directory, 'node_modules', contract.name) },
    { name: server, version, root: dirname(dirname(binary)) },
  ];
  for (const release of releases) {
    const installed = manifest(release.root);
    assert.deepEqual(
      [installed.name, installed.version],
      [release.name, release.version],
    );
    const registryRecord = JSON.parse(
      execFileSync(
        'npm',
        [
          'view',
          `${release.name}@${release.version}`,
          'dist.tarball',
          'dist.integrity',
          '--json',
          ...fromRegistry,
        ],
        { cwd: directory, encoding: 'utf8' },
      ),
    ) as { 'dist.tarball': string; 'dist.integrity': string };
    const integrity = registryRecord['dist.integrity'];
    console.log(
      `${release.name}@${release.version}\n  tarball ${registryRecord['dist.tarball']}\n  integrity ${integrity}`,
    );
    assertLockedIntegrity(lockfile, release.name, release.version, integrity);
    // The test reports the digest of this file, so it must be the release too.
    if (release.name === 'sempiternal-web')
      assert.equal(
        `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`,
        integrity,
      );
  }
  console.log(`server binary ${binary}`);

  // The repository's compiler options, so the two cannot drift apart.
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify({
      extends: join(root, 'tsconfig.base.json'),
      compilerOptions: { types: ['node'], allowImportingTsExtensions: true },
      files: [test],
    }),
  );
  const check = [
    'node_modules/typescript/bin/tsc',
    '--noEmit',
    '--strict',
    '--project',
    'tsconfig.json',
  ];
  console.log(check.join(' '));
  execFileSync(process.execPath, check, { cwd: directory, stdio: 'inherit' });
  console.log('The conformance test type-checks.');

  // Those options skip declaration files. Without the skip, the one error with
  // release 0.2.5 is in the declarations of `@temporalio/worker` 1.26.0, so a
  // second pass reads them all and fails only on the release's own.
  const full = [...check, '--skipLibCheck', 'false', '--pretty', 'false'];
  console.log(full.join(' '));
  const { status, stdout } = spawnSync(process.execPath, full, {
    cwd: directory,
    encoding: 'utf8',
  });
  console.log(stdout);
  assertDeclarationsCheck(status, stdout, ['sempiternal-web', contract.name]);
  console.log('The release declarations type-check.');
  return binary;
}

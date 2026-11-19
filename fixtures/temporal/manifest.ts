import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import {
  isolateTemporalCli,
  temporalExecutable,
} from '../../tooling/temporal-cli.ts';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };

const ownedRoot = fileURLToPath(
  new URL('../../.toolkit/fixtures/', import.meta.url),
);
export type FixtureProfile = 'smoke' | 'standard' | 'preview' | 'stress';
type Ownership = {
  prefix: string;
  namespace: string;
  handlerNamespace: string;
  taskQueue: string;
};
type Probe = { workflowId: string; runId: string };

export async function persistentFixturePath() {
  await mkdir(ownedRoot, { recursive: true, mode: 0o700 });
  return mkdtemp(join(ownedRoot, 'seed-'));
}

export async function writeManifest(
  directory: string,
  manifest: {
    profile: FixtureProfile;
    ownership: Ownership;
    probe: Probe;
    observations: unknown;
  },
) {
  const path = join(directory, 'manifest.json');
  await writeFile(
    path,
    JSON.stringify({ version: 1, toolchain, ...manifest }, null, 2) + '\n',
    { mode: 0o600, flag: 'wx' },
  );
  return path;
}

export async function verifySavedManifest(input: string) {
  const { dirname, basename, isAbsolute, relative, resolve } =
    await import('node:path');
  const { realpath, stat } = await import('node:fs/promises');
  const path = await realpath(resolve(input));
  const location = relative(await realpath(ownedRoot), path);
  assert.ok(
    !isAbsolute(location) &&
      !location.startsWith('..') &&
      /^seed-[^/]+\/manifest\.json$/.test(location),
    'Manifest must be in an owned fixture directory',
  );
  const database = await realpath(join(dirname(path), 'temporal.sqlite'));
  assert.equal(
    dirname(database),
    dirname(path),
    'Fixture database escaped the owned directory',
  );
  assert.equal(basename(database), 'temporal.sqlite');
  assert.ok((await stat(database)).isFile());

  const manifest = JSON.parse(await readFile(path, 'utf8')) as {
    version: number;
    toolchain: typeof toolchain;
    profile: FixtureProfile;
    ownership: Ownership;
    probe: Probe;
  };
  assert.equal(manifest.version, 1);
  assert.deepEqual(manifest.toolchain, toolchain);
  assert.match(manifest.ownership.namespace, /^toolkit-[a-f0-9-]+$/);
  assert.equal(manifest.ownership.namespace, manifest.ownership.prefix);
  assert.equal(manifest.probe.workflowId, `${manifest.ownership.prefix}-probe`);
  assert.ok(manifest.probe.runId);
  const executable = await temporalExecutable();
  const configuration = await isolateTemporalCli();
  const environment = await TestWorkflowEnvironment.createLocal({
    server: {
      executable: { type: 'existing-path', path: executable },
      ip: '127.0.0.1',
      namespace: manifest.ownership.namespace,
      ui: false,
      dbFilename: database,
      extraArgs: configuration,
    },
  });
  try {
    const description =
      await environment.connection.workflowService.describeWorkflowExecution({
        namespace: manifest.ownership.namespace,
        execution: manifest.probe,
      });
    assert.equal(
      description.workflowExecutionInfo?.execution?.runId,
      manifest.probe.runId,
    );
    assert.equal(description.workflowExecutionInfo?.status, 2);
    console.log(
      `Verified saved ${manifest.profile} fixture ${manifest.probe.runId}`,
    );
  } finally {
    await environment.teardown();
  }
}

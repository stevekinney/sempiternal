import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveDevelopmentConfiguration } from './temporal-server.ts';

test('resolves Temporal launcher settings from project files, environment, and flags', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-configuration-'));
  try {
    await writeFile(
      join(directory, 'temporal-toolkit.config.yaml'),
      'persistenceConfig: project.yaml\nui: true\n',
    );
    const variables = {
      TOOLKIT_TEMPORAL_PORT: '7235',
      TOOLKIT_TEMPORAL_PERSISTENCE_CONFIG: 'env.yaml',
    };
    const fromFile = await resolveDevelopmentConfiguration([], {}, directory);
    assert.equal(fromFile.persistenceConfig, 'project.yaml');
    assert.equal(fromFile.ui, true);
    const fromEnvironment = await resolveDevelopmentConfiguration(
      [],
      variables,
      directory,
    );
    assert.equal(fromEnvironment.persistenceConfig, 'env.yaml');
    assert.equal(fromEnvironment.port, 7235);
    const fromFlag = await resolveDevelopmentConfiguration(
      ['--persistence-config', 'flag.yaml'],
      variables,
      directory,
    );
    assert.equal(fromFlag.persistenceConfig, 'flag.yaml');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

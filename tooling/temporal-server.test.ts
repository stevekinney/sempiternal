import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { resolveDevelopmentConfiguration } from './temporal-server.ts';

test('resolves Temporal launcher settings from project files, environment, and flags', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-configuration-'));
  try {
    await writeFile(
      join(directory, 'temporal.config.yaml'),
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

test('keeps Temporal persistence keys and resolves YAML merge aliases', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-configuration-'));
  try {
    const path = join(directory, 'temporal.config.yaml');
    await writeFile(
      path,
      `port: 7234
persistence:
  defaultStore: primary-db
  visibilityStore: visibility-db
  datastores:
    primary-db:
      sql: &postgres
        connectAttributes:
          application_name: temporal
        databaseName: temporal
    visibility-db:
      sql:
        <<: *postgres
        databaseName: temporal_visibility
`,
    );
    const configuration = await resolveDevelopmentConfiguration(
      [],
      {},
      directory,
    );
    assert.equal(configuration.port, 7234);
    assert.ok(configuration.persistence);
    assert.deepEqual(parse(configuration.persistence), {
      persistence: {
        defaultStore: 'primary-db',
        visibilityStore: 'visibility-db',
        datastores: {
          'primary-db': {
            sql: {
              connectAttributes: { application_name: 'temporal' },
              databaseName: 'temporal',
            },
          },
          'visibility-db': {
            sql: {
              connectAttributes: { application_name: 'temporal' },
              databaseName: 'temporal_visibility',
            },
          },
        },
      },
    });
    await writeFile(path, 'persistence: []\n');
    await assert.rejects(
      resolveDevelopmentConfiguration([], {}, directory),
      /Expected persistence to be a mapping/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

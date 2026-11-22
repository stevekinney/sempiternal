import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse, stringify } from 'yaml';
import {
  loadServerConfiguration,
  resolveServerConfiguration,
} from '../src/server-configuration.js';

test('resolves Temporal launcher settings from project files, environment, and flags', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-configuration-'));
  try {
    await writeFile(
      join(directory, 'temporal.config.yaml'),
      'port: 7234\npersistenceConfig: project.yaml\nui: true\nuiPort: 8234\nnamespaces: [project]\n',
    );
    const variables = {
      TOOLKIT_TEMPORAL_PORT: '7235',
      TOOLKIT_TEMPORAL_PERSISTENCE_CONFIG: 'env.yaml',
    };
    const fromFile = await resolveServerConfiguration({}, {}, directory);
    assert.equal(fromFile.persistenceConfig, 'project.yaml');
    assert.equal(fromFile.ui, true);
    const fromEnvironment = await resolveServerConfiguration(
      {},
      variables,
      directory,
    );
    assert.equal(fromEnvironment.persistenceConfig, 'env.yaml');
    assert.equal(fromEnvironment.port, 7235);
    const fromFlag = await resolveServerConfiguration(
      {
        'persistence-config': 'flag.yaml',
        'ui-port': '0',
        namespaces: ['first', 'second'],
      },
      variables,
      directory,
    );
    assert.equal(fromFlag.persistenceConfig, 'flag.yaml');
    assert.equal(fromFlag.uiPort, 0);
    assert.deepEqual(fromFlag.namespaces, ['first', 'second']);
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
    const configuration = await resolveServerConfiguration({}, {}, directory);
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
      resolveServerConfiguration({}, {}, directory),
      /Expected persistence to be a mapping/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('explicit harness configuration is loaded with the same YAML shape', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-configuration-'));
  try {
    const path = join(directory, 'server.yaml');
    const input = {
      port: 0,
      namespaces: ['orders'],
      persistence: { defaultStore: 'main' },
    };
    await writeFile(path, stringify(input));
    const fromFile = await loadServerConfiguration(path);
    const fromObject = await loadServerConfiguration(input);
    assert.equal(fromFile.port, 0);
    assert.deepEqual(fromFile.namespaces, ['orders']);
    assert.deepEqual(parse(fromFile.persistence ?? ''), {
      persistence: input.persistence,
    });
    assert.deepEqual({ ...fromFile }, { ...fromObject });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

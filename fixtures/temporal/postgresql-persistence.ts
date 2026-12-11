import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Connection } from '@temporalio/client';
import { startTemporalServer as startConfiguredTemporalServer } from 'sempiternal-web/testing/server';
import {
  operatorEntry,
  toolkitExecutable,
} from '../../tooling/temporal-server.ts';
import { startTemporalServer, until } from './environment.ts';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../../cli', import.meta.url));
const namespace = 'toolkit-development';
const workflowId = 'postgres-persistence-probe';

async function availablePort() {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const address = listener.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

async function runPostgreSQLFixture() {
  const executable = await toolkitExecutable();
  const { stdout: modulePath } = await execute(
    'go',
    ['list', '-m', '-f', '{{.Dir}}', 'go.temporal.io/server'],
    { cwd: cli },
  );
  const { stdout: binPath } = await execute('pg_config', ['--bindir']);
  const pg = (name: string, args: string[]) =>
    execute(join(binPath.trim(), name), args);
  const directory = await mkdtemp(join(tmpdir(), 'temporal-postgres-'));
  const datastore = join(directory, 'data');
  const port = await availablePort();
  const address = `127.0.0.1:${port}`;
  const persistenceConfig = join(directory, 'persistence.yaml');
  let databaseStarted = false;
  try {
    await pg('initdb', [
      '-D',
      datastore,
      '-U',
      'postgres',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ]);
    await pg('pg_ctl', [
      '-D',
      datastore,
      '-l',
      join(directory, 'postgres.log'),
      '-o',
      `-h 127.0.0.1 -p ${port} -c unix_socket_directories=`,
      '-w',
      'start',
    ]);
    databaseStarted = true;
    const sql = (database: string, ...args: string[]) =>
      pg('psql', [
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '-h',
        '127.0.0.1',
        '-p',
        String(port),
        '-U',
        'postgres',
        '-d',
        database,
        ...args,
      ]);
    await sql('postgres', '-c', 'CREATE DATABASE temporal');
    await sql('postgres', '-c', 'CREATE DATABASE temporal_visibility');
    await writeFile(
      persistenceConfig,
      `persistence:
  numHistoryShards: 1
  defaultStore: main
  visibilityStore: visibility
  datastores:
    main:
      sql: &postgres
        pluginName: postgres12_pgx
        databaseName: temporal
        connectAddr: ${address}
        connectProtocol: tcp
        user: postgres
    visibility:
      sql:
        <<: *postgres
        databaseName: temporal_visibility
`,
      { mode: 0o600 },
    );

    async function rejectsSchema(database: string, failure: RegExp) {
      await assert.rejects(
        execute(
          process.execPath,
          [
            operatorEntry,
            'server',
            'start',
            '--native-executable',
            executable,
            '--port',
            '0',
            '--namespace',
            namespace,
            '--persistence-config',
            persistenceConfig,
          ],
          { timeout: 20_000 },
        ),
        (error) => {
          assert.ok(
            error &&
              typeof error === 'object' &&
              'stderr' in error &&
              'stdout' in error &&
              'code' in error,
          );
          assert.equal(error.code, 1);
          assert.equal(error.stdout, '');
          assert.match(
            String(error.stderr),
            /sql schema version compatibility check failed/,
          );
          assert.ok(String(error.stderr).includes(database));
          assert.match(String(error.stderr), failure);
          return true;
        },
      );
    }
    await rejectsSchema('temporal', /schema_version/);

    const schema = join(modulePath.trim(), 'schema', 'postgresql', 'v12');
    const versions = await readFile(join(schema, 'version.go'), 'utf8');
    const mainVersion = /const Version = "([0-9.]+)"/.exec(versions)?.[1];
    const visibilityVersion = /const VisibilityVersion = "([0-9.]+)"/.exec(
      versions,
    )?.[1];
    assert.ok(mainVersion && visibilityVersion);
    async function installSchema(
      kind: string,
      database: string,
      version: string,
    ) {
      await sql(database, '-f', join(schema, kind, 'schema.sql'));
      await sql(
        database,
        '-c',
        `CREATE TABLE schema_version (
        version_partition INT NOT NULL, db_name VARCHAR(255) NOT NULL, creation_time TIMESTAMP,
        curr_version VARCHAR(64), min_compatible_version VARCHAR(64),
        PRIMARY KEY (version_partition, db_name));
        INSERT INTO schema_version (version_partition, db_name, curr_version, min_compatible_version)
        VALUES (0, '${database}', '${version}', '${version}');`,
      );
    }
    await installSchema('temporal', 'temporal', mainVersion);
    await rejectsSchema('temporal_visibility', /schema_version/);
    await installSchema('visibility', 'temporal_visibility', '0.0');
    await rejectsSchema('temporal_visibility', /version mismatch/);
    await sql(
      'temporal_visibility',
      '-c',
      `UPDATE schema_version SET curr_version = '${visibilityVersion}'`,
    );

    const serverOptions = { serverExecutable: executable, persistenceConfig };
    let runId: string;
    {
      await using server = await startTemporalServer(
        [namespace],
        serverOptions,
      );
      const connection = await Connection.connect({ address: server.address });
      try {
        const started = await connection.workflowService.startWorkflowExecution(
          {
            namespace,
            workflowId,
            workflowType: { name: 'PostgreSQLProbe' },
            taskQueue: { name: 'postgres-persistence' },
            requestId: 'postgres-persistence-start',
          },
        );
        runId = started.runId;
        assert.ok(runId);
        await until(
          'PostgreSQL Visibility indexing',
          (signal) =>
            connection.withAbortSignal(signal, () =>
              connection.workflowService.listWorkflowExecutions({
                namespace,
                query: `WorkflowId = '${workflowId}'`,
              }),
            ),
          (page) =>
            page.executions.some((entry) => entry.execution?.runId === runId),
        );
      } finally {
        await connection.close();
      }
    }
    const configuration = join(directory, 'temporal.config.yaml');
    await writeFile(
      configuration,
      `port: 0
namespaces: [${namespace}]
${await readFile(persistenceConfig, 'utf8')}`,
      { mode: 0o600 },
    );
    async function verifyPersistedWorkflow(address: string) {
      const connection = await Connection.connect({ address });
      try {
        const { history } =
          await connection.workflowService.getWorkflowExecutionHistory({
            namespace,
            execution: { workflowId, runId },
          });
        assert.ok(
          history?.events?.[0]?.workflowExecutionStartedEventAttributes,
        );
        const page = await connection.workflowService.listWorkflowExecutions({
          namespace,
          query: `WorkflowId = '${workflowId}'`,
        });
        assert.ok(
          page.executions.some((entry) => entry.execution?.runId === runId),
        );
      } finally {
        await connection.close();
      }
    }

    {
      const child = spawn(
        process.execPath,
        [
          operatorEntry,
          'server',
          'start',
          '--namespace',
          namespace,
          '--native-executable',
          executable,
        ],
        { cwd: directory, stdio: ['ignore', 'pipe', 'inherit'] },
      );
      const exited = once(child, 'close');
      const lines = createInterface({ input: child.stdout });
      try {
        const [line] = await Promise.race([
          once(lines, 'line', { signal: AbortSignal.timeout(20_000) }),
          exited.then(([code]) => {
            throw new Error(
              `Development server exited before readiness with code ${code}`,
            );
          }),
        ]);
        const { address } = JSON.parse(line);
        await verifyPersistedWorkflow(address);
      } finally {
        lines.close();
        child.kill('SIGTERM');
        await exited;
      }
      assert.deepEqual(await exited, [0, null]);
    }
    {
      await using server = await startConfiguredTemporalServer({
        configuration,
        serverExecutable: executable,
      });
      assert.deepEqual(server.namespaces, [namespace]);
      await verifyPersistedWorkflow(server.address);
    }
  } finally {
    try {
      if (databaseStarted)
        await pg('pg_ctl', ['-D', datastore, '-m', 'fast', '-w', 'stop']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  console.log(
    'PostgreSQL schema checks, namespace provisioning, History, and Visibility verified across CLI and library restarts using standalone and inline configuration.',
  );
}

await runPostgreSQLFixture();

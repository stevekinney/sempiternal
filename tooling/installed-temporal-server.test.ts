import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

const project = process.cwd();
const binDirectory = join(project, 'node_modules', '.bin');
const temporalCli = join(binDirectory, 'temporal');
const requireFromProject = createRequire(join(project, 'package.json'));

type TemporalClient = {
  workflow: {
    start(
      workflowType: string,
      options: {
        workflowId: string;
        taskQueue: string;
      },
    ): Promise<WorkflowHandle>;
    getHandle(workflowId: string, runId?: string): WorkflowHandle;
  };
};

type WorkflowHandle = {
  describe(): Promise<{ status: { name: string }; runId: string }>;
  fetchHistory(): Promise<{ events?: readonly { eventType: number }[] }>;
};

type Connection = { close(): Promise<void> };

async function clientAt(
  address: string,
  namespace: string,
): Promise<{
  client: TemporalClient;
  connection: Connection;
}> {
  const { Client, Connection: TemporalConnection } = requireFromProject(
    '@temporalio/client',
  ) as {
    Client: new (options: {
      connection: Connection;
      namespace: string;
    }) => TemporalClient;
    Connection: { connect(options: { address: string }): Promise<Connection> };
  };
  // The SDK's connection is intentionally created through the installed project's
  // dependency graph, rather than this repository's node_modules.
  const connection = (await TemporalConnection.connect({
    address,
  })) as Connection;
  return {
    client: new Client({
      connection,
      namespace,
    }),
    connection,
  };
}

async function waitForRefused(address: string) {
  const [host, portText] = address.split(':');
  const port = Number(portText);
  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.once('connect', () => {
      socket.destroy();
      reject(
        new Error(`Temporal port ${address} is still accepting connections`),
      );
    });
    socket.once('error', () => resolve());
  });
}

async function waitForReady(
  child: ReturnType<typeof spawn>,
  diagnostics: string[],
): Promise<{ address: string; namespaces: string[] }> {
  const output = createInterface({ input: child.stdout! });
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Timed out waiting for Temporal CLI readiness'));
      }, 30_000);
      const onLine = (line: string) => {
        try {
          const ready = JSON.parse(line) as {
            address?: string;
            namespaces?: string[];
          };
          if (ready.address && ready.namespaces) {
            cleanup();
            resolve({ address: ready.address, namespaces: ready.namespaces });
          }
        } catch {
          diagnostics.push(line);
        }
      };
      const onClose = () => {
        cleanup();
        reject(new Error('Temporal CLI exited before readiness'));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        output.off('line', onLine);
        child.off('close', onClose);
        output.close();
      };
      output.on('line', onLine);
      child.once('close', onClose);
    });
  } finally {
    output.close();
  }
}

function assertNoGoOverride() {
  assert.equal(process.env.TEMPORAL_NATIVE_EXECUTABLE, undefined);
  const go = spawnSync('go', ['version'], { stdio: 'ignore' });
  assert.equal((go.error as NodeJS.ErrnoException | undefined)?.code, 'ENOENT');
  const pathServer = spawnSync('temporal-server', [], {
    stdio: 'ignore',
    timeout: 1000,
  });
  assert.equal(
    (pathServer.error as NodeJS.ErrnoException | undefined)?.code,
    'ENOENT',
  );
}

test('installed temporal CLI starts a native server and preserves workflow state/history', async () => {
  assertNoGoOverride();
  assert.ok(existsSync(temporalCli), `missing installed CLI: ${temporalCli}`);
  const nativePackage = `temporal-server-${process.platform}-${process.arch}`;
  assert.ok(
    existsSync(
      requireFromProject.resolve(`${nativePackage}/bin/temporal-server`),
    ),
  );
  const notices = requireFromProject.resolve(
    `${nativePackage}/THIRD_PARTY_NOTICES.txt`,
  );
  assert.match(readFileSync(notices, 'utf8'), /go\.temporal\.io\/server v/);
  const namespace = `installed-cli-${process.pid}`;
  const child = spawn(
    temporalCli,
    [
      'server',
      'start',
      '--port',
      '0',
      '--namespace',
      namespace,
      '--shutdown-on-stdin-close',
    ],
    {
      cwd: project,
      env: { ...process.env, TEMPORAL_NATIVE_EXECUTABLE: undefined },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const closed = once(child, 'close');
  void closed.catch(() => {});
  const diagnostics: string[] = [];
  child.stderr
    ?.setEncoding('utf8')
    .on('data', (chunk: string) => diagnostics.push(chunk));
  try {
    const ready = await waitForReady(child, diagnostics);
    assert.deepEqual(ready.namespaces, [namespace]);
    const { client, connection } = await clientAt(ready.address, namespace);
    try {
      const workflowId = `installed-cli-workflow-${process.pid}`;
      const started = await client.workflow.start('acceptanceWorkflow', {
        workflowId,
        taskQueue: 'acceptance-task-queue',
      });
      const described = await started.describe();
      assert.equal(described.status.name, 'RUNNING');
      assert.ok(described.runId);
      const history = await client.workflow
        .getHandle(workflowId, described.runId)
        .fetchHistory();
      assert.ok((history.events?.length ?? 0) >= 1);
      assert.equal(
        history.events?.[0]?.eventType,
        1, // EVENT_TYPE_WORKFLOW_EXECUTION_STARTED
      );
    } finally {
      await connection.close();
    }
    child.stdin.end();
    const [code] = (await closed) as [number | null];
    assert.equal(code, 0, diagnostics.join(''));
    await waitForRefused(ready.address);
  } finally {
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM');
    await closed;
  }
});

test('installed temporal-web testing server seeds exact state and disposes cleanly', async () => {
  assertNoGoOverride();
  const testingServer = (await import(
    pathToFileURL(requireFromProject.resolve('temporal-web/testing/server'))
      .href
  )) as {
    startTemporalServer: (
      namespaces: readonly string[],
      options: {
        seed(context: { client: TemporalClient }): Promise<void>;
      },
    ) => Promise<{
      address: string;
      namespaces: readonly string[];
      [Symbol.asyncDispose](): Promise<void>;
    }>;
  };
  let seeded:
    { workflowId: string; runId: string; historyLength: number } | undefined;
  const server = await testingServer.startTemporalServer(
    ['installed-harness'],
    {
      async seed({ client }) {
        const workflowId = `installed-harness-workflow-${process.pid}`;
        const handle = await client.workflow.start('acceptanceWorkflow', {
          workflowId,
          taskQueue: 'acceptance-task-queue',
        });
        const described = await handle.describe();
        const history = await handle.fetchHistory();
        seeded = {
          workflowId,
          runId: described.runId,
          historyLength: history.events?.length ?? 0,
        };
        assert.equal(described.status.name, 'RUNNING');
        assert.ok(seeded.historyLength >= 1);
      },
    },
  );
  try {
    assert.equal(server.address.startsWith('127.0.0.1:'), true);
    assert.deepEqual(server.namespaces, ['installed-harness']);
    assert.ok(seeded?.workflowId);
    assert.ok(seeded?.runId);
    assert.ok((seeded?.historyLength ?? 0) >= 1);
  } finally {
    await server[Symbol.asyncDispose]();
  }
  await waitForRefused(server.address);
});

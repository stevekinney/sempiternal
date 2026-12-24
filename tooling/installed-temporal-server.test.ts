import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const project = process.cwd();
const binDirectory = join(project, 'node_modules', '.bin');
const temporalCli = join(binDirectory, 'sempiternal');
const temporalMcp = join(binDirectory, 'sempiternal-mcp');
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
  result(): Promise<unknown>;
  fetchHistory(): Promise<{ events?: readonly { eventType: number }[] }>;
};

type Connection = { close(): Promise<void> };
type InstalledMcpClient = {
  connect(transport: unknown): Promise<void>;
  listTools(): Promise<{ tools: { name: string }[] }>;
  callTool(input: {
    name: string;
    arguments: Record<string, unknown>;
  }): Promise<unknown>;
  close(): Promise<void>;
};
type InstalledStdioClientTransport = new (options: {
  command: string;
  args: string[];
}) => unknown;
type InstalledTestingServer = {
  startTemporalServer: {
    (options: {
      configuration: {
        port: number;
        namespaces: readonly string[];
        database: string;
        codecKeyFile: string;
      };
      seed(context: { client: TemporalClient }): Promise<void>;
    }): Promise<InstalledServer>;
    (
      namespaces: readonly string[],
      options: { seed(context: { client: TemporalClient }): Promise<void> },
    ): Promise<InstalledServer>;
  };
};

type InstalledServer = {
  address: string;
  codecUrl?: string;
  namespaces?: readonly string[];
  [Symbol.asyncDispose](): Promise<void>;
};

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

/**
 * Choose a free port below the range the system hands out, so the server started next cannot be
 * given it. `loopback-port.ts` does the same, but this file is copied alone into its test machines.
 */
async function freeLoopbackPort(): Promise<number> {
  const size = 12_768;
  const start = randomInt(size);
  for (let step = 0; step < size; step++) {
    const port = 20_000 + ((start + step) % size);
    const server = net.createServer();
    try {
      const listening = once(server, 'listening');
      server.listen(port, '127.0.0.1');
      await listening;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'EADDRINUSE' || code === 'EACCES') continue;
      throw error;
    }
    const closed = once(server, 'close');
    server.close();
    await closed;
    return port;
  }
  throw new Error('No free loopback port.');
}

async function waitForReady(
  child: ReturnType<typeof spawn>,
  diagnostics: string[],
): Promise<{
  address: string;
  namespaces: string[];
  mcpUrl?: string;
  uiUrl?: string;
}> {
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
            mcpUrl?: string;
            uiUrl?: string;
          };
          if (ready.address && ready.namespaces) {
            cleanup();
            resolve({
              address: ready.address,
              namespaces: ready.namespaces,
              mcpUrl: ready.mcpUrl,
              uiUrl: ready.uiUrl,
            });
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

async function verifyPackagedWorkflow(
  address: string,
  namespace: string,
  client: TemporalClient,
) {
  const { z } = requireFromProject('zod') as typeof import('zod');
  const { Worker, NativeConnection } = requireFromProject(
    '@temporalio/worker',
  ) as {
    Worker: {
      create(options: {
        connection: Connection;
        namespace: string;
        taskQueue: string;
        workflowsPath: string;
      }): Promise<{ runUntil<T>(callback: () => Promise<T>): Promise<T> }>;
    };
    NativeConnection: {
      connect(options: { address: string }): Promise<Connection>;
    };
  };
  const { Client: McpClient } = requireFromProject(
    '@modelcontextprotocol/sdk/client/index.js',
  ) as {
    Client: new (identity: {
      name: string;
      version: string;
    }) => InstalledMcpClient;
  };
  const { StdioClientTransport } = requireFromProject(
    '@modelcontextprotocol/sdk/client/stdio.js',
  ) as { StdioClientTransport: InstalledStdioClientTransport };
  const workflowsPath = join(project, 'acceptance-workflow.cjs');
  writeFileSync(
    workflowsPath,
    `
const { condition, defineQuery, defineSignal, setHandler } = require('@temporalio/workflow');
exports.acceptanceWorkflow = async () => {
  let released = false;
  setHandler(defineQuery('ready'), () => true);
  setHandler(defineSignal('release'), () => { released = true; });
  await condition(() => released);
  return 'released';
};
`,
  );
  const taskQueue = 'installed-acceptance';
  const workflowId = `installed-cli-workflow-${process.pid}`;
  const endpoint = ['--address', address, '--namespace', namespace];
  const execute = promisify(execFile);
  const response = z.object({
    version: z.literal(1),
    ok: z.literal(true),
    data: z.unknown(),
  });
  const native = await NativeConnection.connect({ address });
  try {
    const worker = await Worker.create({
      connection: native,
      namespace,
      taskQueue,
      workflowsPath,
    });
    await worker.runUntil(async () => {
      const { stdout } = await execute(temporalCli, [
        'workflow',
        'start',
        ...endpoint,
        '--receipt-directory',
        join(project, 'receipts'),
        '--workflow-id',
        workflowId,
        '--workflow-type',
        'acceptanceWorkflow',
        '--task-queue',
        taskQueue,
        '--request-id',
        randomUUID(),
      ]);
      const started = z
        .object({
          execution: z.object({
            kind: z.literal('workflow-execution'),
            connectionId: z.string(),
            namespace: z.string(),
            workflowId: z.string(),
            runId: z.uuid(),
          }),
        })
        .parse(response.parse(JSON.parse(stdout)).data);
      assert.equal(started.execution.workflowId, workflowId);
      const watched = await execute(temporalCli, [
        'connection',
        'status',
        ...endpoint,
        '--watch',
        '--watch-samples',
        '1',
        '--output',
        'ndjson',
        '--input',
        JSON.stringify({ namespace, executions: [started.execution] }),
      ]);
      const frames = watched.stdout
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.equal(frames.length, 2);
      assert.equal(frames[0].type, 'sample');
      const sampled = z
        .object({
          executions: z.array(
            z.object({
              execution: z.object({ runId: z.uuid() }),
              observation: z.object({ state: z.literal('observed') }),
            }),
          ),
        })
        .parse(response.parse(frames[0].result).data);
      assert.equal(
        sampled.executions[0]?.execution.runId,
        started.execution.runId,
      );
      assert.deepEqual(frames[1], {
        version: 1,
        type: 'end',
        state: 'completed',
        samples: 1,
      });
      const control = new McpClient({
        name: 'installed-temporal-walkthrough',
        version: '1',
      });
      await control.connect(
        new StdioClientTransport({
          command: temporalCli,
          args: ['mcp', ...endpoint],
        }),
      );
      try {
        const tool = async (name: string, input: Record<string, unknown>) => {
          const value = z
            .object({ structuredContent: z.unknown() })
            .parse(
              await control.callTool({ name, arguments: input }),
            ).structuredContent;
          assert.equal(
            z.object({ ok: z.boolean() }).parse(value).ok,
            true,
            JSON.stringify(value),
          );
          return response.parse(value).data;
        };
        const execution = started.execution;
        const ready = z
          .object({ result: z.tuple([z.object({ data: z.string() })]) })
          .parse(
            await tool('temporal_workflow_query', {
              execution,
              name: 'ready',
              arguments: { encoding: 'application', values: [] },
            }),
          );
        assert.equal(
          JSON.parse(
            Buffer.from(ready.result[0].data, 'base64').toString('utf8'),
          ),
          true,
        );
        const described = z
          .object({ status: z.string() })
          .parse(
            await tool('temporal_workflow_describe', { selector: execution }),
          );
        assert.equal(described.status, 'running');
        await tool('temporal_workflow_signal', {
          execution,
          name: 'release',
          requestId: randomUUID(),
          arguments: { encoding: 'application', values: [] },
        });
        const handle = client.workflow.getHandle(workflowId, execution.runId);
        assert.equal(await handle.result(), 'released');
        const completed = z
          .object({ status: z.string() })
          .parse(
            await tool('temporal_workflow_describe', { selector: execution }),
          );
        assert.equal(completed.status, 'completed');
        assert.equal((await handle.fetchHistory()).events?.[0]?.eventType, 1);
      } finally {
        await control.close();
      }
    });
  } finally {
    await native.close();
  }
}

test('packed CLI runs the documented native quickstart', async () => {
  const sample = mkdtempSync(join(project, 'native-quickstart-'));
  try {
    for (const file of ['run.ts', 'workflow.ts']) {
      copyFileSync(
        new URL(
          `../documentation/examples/native-quickstart/${file}`,
          import.meta.url,
        ),
        join(sample, file),
      );
    }
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(sample, 'run.ts')],
      { cwd: sample, timeout: 90_000 },
    );
    assert.match(
      stdout,
      /Read-only operator can describe the Run; approval denied\./,
    );
    assert.match(stdout, /Approval recovered after Worker replacement\./);
    assert.match(stdout, /One metadata observation matched the exact Run\./);
  } finally {
    rmSync(sample, { recursive: true, force: true });
  }
});

test('packed CLI runs the documented model Activity without leaking its key or response', async () => {
  const sample = mkdtempSync(join(project, 'native-model-activity-'));
  const execute = promisify(execFile);
  try {
    for (const file of ['activities.ts', 'run.ts', 'workflow.ts']) {
      copyFileSync(
        new URL(
          `../documentation/examples/native-model-activity/${file}`,
          import.meta.url,
        ),
        join(sample, file),
      );
    }
    writeFileSync(join(sample, 'package.json'), '{"type":"module"}');
    const counts = (stdout: string) =>
      JSON.parse(stdout.trim().split('\n').at(-1)!) as {
        providerCalls: number;
        observations: unknown;
      };
    const direct = counts(
      (
        await execute(process.execPath, [join(sample, 'run.ts')], {
          cwd: sample,
        })
      ).stdout,
    );
    assert.equal(direct.providerCalls, 1);
    assert.equal(direct.observations, 1);

    writeFileSync(
      join(sample, 'canary.ts'),
      `
import assert from 'node:assert/strict';
import { demoAccountRef, withNativeModelExample } from './run.ts';

const demoKey = process.env.CANARY_KEY;
const demoResponse = process.env.CANARY_RESPONSE;
await withNativeModelExample(
  { demoKey, demoResponse, captureMetadata: true },
  async (demo) => {
    await demo.client.workflow.execute('nativeModelWorkflow', {
      taskQueue: demo.taskQueue,
      workflowId: 'native-model-canary',
      workflowExecutionTimeout: '30 seconds',
      args: [demoAccountRef, 'demo-operation', 'hello'],
    });
    console.log(
      JSON.stringify({
        providerCalls: demo.providerCalls(),
        observations: demo.observations,
      }),
    );
    // Without this, a provider that sent no body would pass the leak check.
    const response = await fetch('http://' + demo.providerAddress + '/model', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + demoKey },
    });
    assert.ok((await response.text()) === demoResponse, 'canary body not sent');
  },
);
`,
    );
    const key = `canary-key-${randomUUID()}`;
    const body = `canary-response-${randomUUID()}`;
    const { stdout, stderr } = await execute(
      process.execPath,
      [join(sample, 'canary.ts')],
      {
        cwd: sample,
        env: { ...process.env, CANARY_KEY: key, CANARY_RESPONSE: body },
      },
    );
    const captured = counts(stdout);
    assert.equal(captured.providerCalls, 1);
    assert.ok(Array.isArray(captured.observations));
    assert.equal(captured.observations.length, 1);
    for (const canary of [key, body])
      assert.ok(!(stdout + stderr).includes(canary), 'a canary reached output');
  } finally {
    rmSync(sample, { recursive: true, force: true });
  }
});

test('packed CLI runs the documented plan Activity on a simulated sign-in', async () => {
  const sample = mkdtempSync(join(project, 'native-subscription-'));
  try {
    for (const file of [
      'subscription.ts',
      'subscription-run.ts',
      'subscription-workflow.ts',
    ]) {
      copyFileSync(
        new URL(
          `../documentation/examples/native-model-activity/${file}`,
          import.meta.url,
        ),
        join(sample, file),
      );
    }
    writeFileSync(join(sample, 'package.json'), '{"type":"module"}');
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(sample, 'subscription-run.ts')],
      { cwd: sample, timeout: 90_000 },
    );
    const answer = JSON.parse(stdout.trim().split('\n').at(-1)!) as {
      responseId: string;
      planRequests: number;
      meteredRequests: number;
    };
    assert.match(answer.responseId, /^resp_/);
    assert.equal(answer.planRequests, 1);
    assert.equal(answer.meteredRequests, 0);
  } finally {
    rmSync(sample, { recursive: true, force: true });
  }
});

test('installed CLI without the Worker runtime serves help and the UI health check', async () => {
  assertNoGoOverride();
  assert.throws(() => requireFromProject.resolve('@temporalio/worker'), {
    code: 'MODULE_NOT_FOUND',
  });
  const help = await promisify(execFile)(temporalCli, ['help'], {
    cwd: project,
  });
  assert.match(help.stdout, /^Usage: sempiternal <command>[\s\S]*\bserver\b/);
  const uiPort = await freeLoopbackPort();
  const child = spawn(
    temporalCli,
    [
      'server',
      'start',
      '--port',
      '0',
      '--ui-port',
      String(uiPort),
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
    assert.equal(ready.uiUrl, `http://127.0.0.1:${uiPort}`);
    assert.equal((await fetch(`${ready.uiUrl}/healthz`)).status, 200);
    child.stdin.end();
    const [code] = (await closed) as [number | null];
    assert.equal(code, 0, diagnostics.join(''));
    await waitForRefused(ready.address);
    await waitForRefused(`127.0.0.1:${uiPort}`);
  } finally {
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM');
    await closed;
  }
});

test('packed CLI, SDK Worker, and MCP complete an exact Workflow Run', async () => {
  assertNoGoOverride();
  assert.ok(existsSync(temporalCli), `missing installed CLI: ${temporalCli}`);
  assert.ok(!existsSync(join(binDirectory, 'temporal')));
  const nativePackage = `temporal-server-${process.platform}-${process.arch}`;
  accessSync(
    requireFromProject.resolve(`${nativePackage}/bin/temporal-server`),
    constants.X_OK,
  );
  const notices = requireFromProject.resolve(
    `${nativePackage}/THIRD_PARTY_NOTICES.txt`,
  );
  assert.match(readFileSync(notices, 'utf8'), /go\.temporal\.io\/server v/);
  const namespace = `installed-cli-${process.pid}`;
  const configurationPath = join(project, 'temporal.config.yaml');
  const databasePath = join(project, 'installed.sqlite');
  writeFileSync(
    configurationPath,
    `port: 1
namespaces: [${namespace}]
database: installed.sqlite
`,
    { flag: 'wx' },
  );
  const token = randomBytes(32).toString('hex');
  const tokenFile = join(project, 'mcp-token');
  writeFileSync(tokenFile, token, { mode: 0o600, flag: 'wx' });
  const uiPort = await freeLoopbackPort();
  const child = spawn(
    temporalCli,
    [
      'server',
      'start',
      '--port',
      '0',
      '--ui-port',
      String(uiPort),
      '--shutdown-on-stdin-close',
      '--mcp-port',
      '0',
      '--mcp-token-file',
      tokenFile,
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
    // The packaged Temporal UI, launched by the CLI as its own process.
    assert.equal(ready.uiUrl, `http://127.0.0.1:${uiPort}`);
    assert.equal((await fetch(`${ready.uiUrl}/connections`)).status, 200);
    assert.equal((await fetch(`${ready.uiUrl}/healthz`)).status, 200);
    assert.ok(ready.mcpUrl);
    assert.equal((await fetch(ready.mcpUrl)).status, 401);
    const { Client: McpClient } = requireFromProject(
      '@modelcontextprotocol/sdk/client/index.js',
    ) as {
      Client: new (identity: {
        name: string;
        version: string;
      }) => InstalledMcpClient;
    };
    const { StreamableHTTPClientTransport } = requireFromProject(
      '@modelcontextprotocol/sdk/client/streamableHttp.js',
    ) as {
      StreamableHTTPClientTransport: new (
        url: URL,
        options: { requestInit: RequestInit },
      ) => unknown;
    };
    const remote = new McpClient({
      name: 'installed-remote-mcp',
      version: '1',
    });
    try {
      await remote.connect(
        new StreamableHTTPClientTransport(new URL(ready.mcpUrl), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      const { tools } = await remote.listTools();
      assert.ok(
        tools.some(({ name }) => name === 'temporal_workflow_describe'),
      );
      assert.ok(
        !tools.some(({ name }) => name === 'temporal_host_server_start'),
      );
      const { client, connection } = await clientAt(ready.address, namespace);
      try {
        const workflowId = 'remote-mcp-probe';
        const handle = await client.workflow.start('RemoteProbe', {
          workflowId,
          taskQueue: 'remote-probe',
        });
        const { runId } = await handle.describe();
        const result = await remote.callTool({
          name: 'temporal_workflow_describe',
          arguments: {
            selector: {
              kind: 'workflow-execution',
              connectionId: 'embedded-temporal',
              namespace,
              workflowId,
              runId,
            },
          },
        });
        assert.equal(
          (result as { structuredContent?: { data?: { status?: string } } })
            .structuredContent?.data?.status,
          'running',
        );
      } finally {
        await connection.close();
      }
    } finally {
      await remote.close();
    }
    assert.deepEqual(ready.namespaces, [namespace]);
    assert.notEqual(ready.address.split(':').at(-1), '1');
    assert.ok(
      existsSync(databasePath),
      'configured SQLite database was not created',
    );
    const { client, connection } = await clientAt(ready.address, namespace);
    try {
      await verifyPackagedWorkflow(ready.address, namespace, client);
    } finally {
      await connection.close();
    }
    child.stdin.end();
    const [code] = (await closed) as [number | null];
    assert.equal(code, 0, diagnostics.join(''));
    await waitForRefused(ready.address);
    await waitForRefused(new URL(ready.mcpUrl).host);
  } finally {
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM');
    await closed;
    rmSync(configurationPath);
    rmSync(tokenFile);
  }
});

test(
  'packed CLI leaves a busy port with its owner and cleans up on SIGTERM',
  { timeout: 60_000 },
  async () => {
    assertNoGoOverride();
    const scratch = mkdtempSync(join(project, 'installed-lifecycle-'));
    const environment = {
      ...process.env,
      TMPDIR: scratch,
      TEMP: scratch,
      TMP: scratch,
    };
    const namespace = 'installed-lifecycle';
    const child = spawn(
      temporalCli,
      ['server', 'start', '--port', '0', '--namespace', namespace],
      {
        cwd: project,
        env: environment,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const closed = once(child, 'close');
    void closed.catch(() => {});
    const diagnostics: string[] = [];
    child.stderr
      .setEncoding('utf8')
      .on('data', (chunk: string) => diagnostics.push(chunk));
    try {
      const ready = await waitForReady(child, diagnostics);
      assert.deepEqual(ready.namespaces, [namespace]);
      const directories = readdirSync(scratch);
      const databases = directories.filter((entry) =>
        entry.startsWith('temporal-local-'),
      );
      assert.equal(databases.length, 1);
      assert.ok(existsSync(join(scratch, databases[0]!, 'temporal.sqlite')));

      const { client, connection } = await clientAt(ready.address, namespace);
      try {
        const owned = await client.workflow.start('InstalledLifecycleProbe', {
          workflowId: 'still-owned',
          taskQueue: 'installed-lifecycle',
        });
        const port = ready.address.split(':').at(-1)!;
        await assert.rejects(
          promisify(execFile)(
            temporalCli,
            ['server', 'start', '--port', port],
            {
              cwd: project,
              env: environment,
              timeout: 10_000,
            },
          ),
          (
            error: Error & { code?: number; stdout?: string; stderr?: string },
          ) => {
            assert.equal(error.code, 1);
            assert.equal(error.stdout, '');
            assert.match(
              error.stderr ?? '',
              /reserve frontend port:.*address already in use/i,
            );
            return true;
          },
        );
        assert.equal((await owned.describe()).status.name, 'RUNNING');
        assert.deepEqual(readdirSync(scratch), directories);
      } finally {
        await connection.close();
      }
      assert.ok(child.kill('SIGTERM'));
      assert.deepEqual(await closed, [0, null], diagnostics.join(''));
      await waitForRefused(ready.address);
      assert.deepEqual(readdirSync(scratch), []);
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGTERM');
      try {
        await closed;
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
  },
);

test('installed sempiternal-web testing server seeds exact state and disposes cleanly', async () => {
  assertNoGoOverride();
  assert.equal(existsSync(temporalCli), false);
  assert.throws(() => requireFromProject.resolve('sempiternal/package.json'), {
    code: 'MODULE_NOT_FOUND',
  });
  assert.throws(
    () =>
      requireFromProject.resolve('@modelcontextprotocol/sdk/client/index.js'),
    { code: 'MODULE_NOT_FOUND' },
  );
  const testingServer = (await import(
    pathToFileURL(requireFromProject.resolve('sempiternal-web/testing/server'))
      .href
  )) as InstalledTestingServer;
  let seeded:
    { workflowId: string; runId: string; historyLength: number } | undefined;
  const database = join(project, 'installed-harness.sqlite');
  const codecKeyFile = join(project, 'installed-harness-codec.key');
  writeFileSync(codecKeyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
  const server = await testingServer.startTemporalServer({
    configuration: {
      port: 0,
      namespaces: ['installed-harness'],
      database,
      codecKeyFile,
    },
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
  });
  try {
    assert.ok(server.codecUrl);
    const decoded = await fetch(new URL('/decode', server.codecUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payloads: [] }),
    });
    assert.equal(decoded.status, 200);
    assert.deepEqual(await decoded.json(), { payloads: [] });
    assert.ok(existsSync(database));
    assert.equal(server.address.startsWith('127.0.0.1:'), true);
    assert.deepEqual(server.namespaces, ['installed-harness']);
    assert.ok(seeded?.workflowId);
    assert.ok(seeded?.runId);
    assert.ok((seeded?.historyLength ?? 0) >= 1);
  } finally {
    await server[Symbol.asyncDispose]();
  }
  await waitForRefused(server.address);
  await waitForRefused(new URL(server.codecUrl).host);
});

test('standalone MCP describes a seeded Workflow Run over STDIO with a named profile', async () => {
  assertNoGoOverride();
  assert.equal(existsSync(temporalCli), false);
  assert.ok(existsSync(temporalMcp), `missing installed MCP: ${temporalMcp}`);
  assert.throws(() => requireFromProject.resolve('sempiternal/package.json'), {
    code: 'MODULE_NOT_FOUND',
  });
  assert.throws(() => requireFromProject.resolve('@temporalio/worker'), {
    code: 'MODULE_NOT_FOUND',
  });
  const { z } = requireFromProject('zod') as typeof import('zod');
  const { Client: McpClient } = requireFromProject(
    '@modelcontextprotocol/sdk/client/index.js',
  ) as {
    Client: new (identity: {
      name: string;
      version: string;
    }) => InstalledMcpClient;
  };
  const { StdioClientTransport } = requireFromProject(
    '@modelcontextprotocol/sdk/client/stdio.js',
  ) as { StdioClientTransport: InstalledStdioClientTransport };
  const testingServer = (await import(
    pathToFileURL(requireFromProject.resolve('sempiternal-web/testing/server'))
      .href
  )) as InstalledTestingServer;
  const profilesFile = join(
    project,
    `installed-mcp-profiles-${process.pid}.json`,
  );
  let seeded: { workflowId: string; runId: string } | undefined;
  const server = await testingServer.startTemporalServer(['installed-mcp'], {
    async seed({ client }) {
      const workflowId = `installed-mcp-workflow-${process.pid}`;
      const handle = await client.workflow.start('acceptanceWorkflow', {
        workflowId,
        taskQueue: 'installed-mcp-task-queue',
      });
      seeded = { workflowId, runId: (await handle.describe()).runId };
    },
  });
  writeFileSync(
    profilesFile,
    JSON.stringify({
      profiles: {
        installed: {
          address: server.address,
          namespace: 'installed-mcp',
          context: 'installed-mcp-profile',
        },
      },
    }),
  );
  const control = new McpClient({ name: 'installed-mcp-test', version: '1' });
  try {
    assert.ok(seeded, 'testing server did not complete its seed callback');
    await control.connect(
      new StdioClientTransport({
        command: temporalMcp,
        args: ['--profile', 'installed', '--profiles-file', profilesFile],
      }),
    );
    const value = z.object({ structuredContent: z.unknown() }).parse(
      await control.callTool({
        name: 'temporal_workflow_describe',
        arguments: {
          selector: {
            kind: 'workflow-execution',
            connectionId: 'installed-mcp-profile',
            namespace: 'installed-mcp',
            workflowId: seeded.workflowId,
            runId: seeded.runId,
          },
        },
      }),
    ).structuredContent;
    const result = z
      .object({
        ok: z.literal(true),
        data: z.object({
          status: z.string(),
          execution: z.object({ runId: z.uuid() }),
        }),
      })
      .parse(value);
    assert.equal(result.data.status, 'running');
    assert.equal(result.data.execution.runId, seeded.runId);
  } finally {
    await control.close();
    await server[Symbol.asyncDispose]();
    rmSync(profilesFile, { force: true });
  }
  await waitForRefused(server.address);
});

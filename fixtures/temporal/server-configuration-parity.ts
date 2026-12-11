import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client, Connection } from '@temporalio/client';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { failureSchema, hostOperations, successSchema } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  createHttpHandler,
  createLocalOperatorHost,
  createTemporalOperator,
} from 'sempiternal-web/server';
import { mcpEntry } from '../../tooling/temporal-server.ts';
import { createSvelteParity } from './svelte-operator-parity.ts';

const { serverStart, serverStatus, serverStop } = hostOperations;

export async function verifyServerConfigurationParity(
  directory: string,
  client: Client,
  profileArguments: string[],
  serverExecutable: string,
) {
  const namespace = 'configured-server-parity';
  const workflowId = 'configuration-parity';
  const configuration = join(directory, 'temporal.config.yaml');
  const database = join(directory, 'configured.sqlite');
  await writeFile(
    configuration,
    `port: 0\nnamespaces: [${namespace}]\ndatabase: ${JSON.stringify(database)}\n`,
  );
  const servers = { fixture: { options: { configuration, serverExecutable } } };
  const preset = { preset: 'fixture' };
  let runId: string | undefined;

  async function verifyLifecycle(
    call: (
      operation: typeof serverStart,
      input: typeof preset,
    ) => Promise<unknown>,
  ) {
    assert.deepEqual(await call(serverStatus, preset), { state: 'closed' });
    const running = serverStart.output.parse(await call(serverStart, preset));
    assert.equal(running.state, 'running');
    assert.deepEqual(await call(serverStatus, preset), running);
    await access(database);
    const connection = await Connection.connect({ address: running.endpoint });
    try {
      const handle = new Client({ connection, namespace }).workflow.getHandle(
        workflowId,
        runId,
      );
      if (runId === undefined) {
        const seeded = await new Client({
          connection,
          namespace,
        }).workflow.start('ConfigurationProbe', {
          workflowId,
          taskQueue: 'configuration-parity',
        });
        runId = seeded.firstExecutionRunId;
        assert.ok(runId);
      } else {
        assert.equal((await handle.describe()).runId, runId);
        assert.ok((await handle.fetchHistory()).events?.length);
      }
    } finally {
      await connection.close();
    }
    assert.deepEqual(await call(serverStop, preset), { state: 'closed' });
    assert.deepEqual(await call(serverStatus, preset), { state: 'closed' });
  }

  const modulePath = join(directory, 'configured-server-host.mjs');
  await writeFile(
    modulePath,
    `
    import { createLocalOperatorHost } from ${JSON.stringify(import.meta.resolve('sempiternal-web/server'))};
    export default () => ({ identity: 'configured-server', host: createLocalOperatorHost({ servers: ${JSON.stringify(servers)} }) });
  `,
  );
  const mcp = new McpClient({
    name: 'server-configuration-parity',
    version: '1',
  });
  try {
    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          mcpEntry,
          ...profileArguments,
          '--cluster',
          '--module',
          modulePath,
        ],
      }),
    );
    const toolName = 'temporal_host_server_start';
    assert.ok(
      (await mcp.listTools()).tools.some(({ name }) => name === toolName),
    );
    assert.equal(
      (
        await mcp.callTool({
          name: toolName,
          arguments: { ...preset, configuration },
        })
      ).isError,
      true,
    );
    await assert.rejects(access(database), { code: 'ENOENT' });
    await verifyLifecycle(async (operation, input) => {
      const result = await mcp.callTool({
        name: `temporal_${operation.descriptor.id.replaceAll('.', '_')}`,
        arguments: input,
      });
      return successSchema.parse(result.structuredContent).data;
    });
  } finally {
    await mcp.close();
  }

  await using host = createLocalOperatorHost({ servers });
  const { executor } = createTemporalOperator(client, {
    identity: 'configured-server',
    host,
  });
  const origin = 'http://configured-server.invalid';
  const scope = {
    connectionId: 'configuration-parity',
    authorizationKey: randomUUID(),
  };
  let allowed = false;
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal: 'configuration-parity',
      scope,
      authorize: () => (allowed ? 'allowed' : 'forbidden'),
    }),
  });
  async function web(operation: string, input: unknown) {
    const response = await handler(
      new Request(origin + '/temporal', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, operation, input, context: scope }),
      }),
    );
    return response.json();
  }
  const denied = failureSchema.parse(
    await web(serverStart.descriptor.id, preset),
  );
  assert.equal(denied.error.code, 'FORBIDDEN');
  assert.equal(denied.error.outcome, 'not-dispatched');
  allowed = true;
  const invalid = failureSchema.parse(
    await web(serverStart.descriptor.id, { ...preset, configuration }),
  );
  assert.equal(invalid.error.outcome, 'not-dispatched');
  assert.deepEqual(
    successSchema.parse(await web(serverStatus.descriptor.id, preset)).data,
    { state: 'closed' },
  );
  const transport = createHttpTransport({
    endpoint: origin + '/temporal',
    context: scope,
    headers: () => ({ origin }),
    fetch: (input, init) => handler(new Request(input, init)),
  });
  await verifyLifecycle((operation, input) =>
    transport.execute(operation, input),
  );

  const svelte = await createSvelteParity(scope, web);
  await verifyLifecycle((operation, input) =>
    operation === serverStatus
      ? svelte.read(operation, input)
      : svelte.command(operation, input),
  );
}

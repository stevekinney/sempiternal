import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import {
  doctorOperation,
  hostOperations,
  schemaOperation,
  successSchema,
  workflowOperations,
} from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  createHttpHandler,
  createLocalOperatorHost,
  createTemporalOperator,
  diagnoseTemporalConnection,
  forwardHostOperations,
  startConfiguredCodecServer,
} from 'sempiternal-web/server';
import {
  mcpEntry,
  operatorEntry,
  toolkitExecutable,
} from '../../tooling/temporal-server.ts';
import { cliInvoker, mcpInvoker } from './parity-transports.ts';
import { startTemporalServer } from './environment.ts';
import { verifyServerConfigurationParity } from './server-configuration-parity.ts';

const execute = promisify(execFile);

type DoctorCheck = { status: 'pass' | 'fail' | 'skip'; message: string };
type DoctorResult = { ok: boolean; checks: Record<string, DoctorCheck> };

async function unusedAddress() {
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
  return `127.0.0.1:${address.port}`;
}

async function run(arguments_: readonly string[], entry = operatorEntry) {
  try {
    const result = await execute(process.execPath, [entry, ...arguments_], {
      cwd: process.cwd(),
      timeout: 20_000,
    });
    return { exit: 0, output: JSON.parse(result.stdout) as unknown };
  } catch (error) {
    assert.ok(error && typeof error === 'object');
    const failure = error as {
      code?: number;
      stdout?: string;
      stderr?: string;
    };
    assert.ok(
      failure.stdout?.trim(),
      failure.stderr ?? 'Operator returned no JSON.',
    );
    return {
      exit: failure.code ?? 1,
      output: JSON.parse(failure.stdout!) as unknown,
    };
  }
}

function doctor(value: unknown, expectedExit: number) {
  const result = value as DoctorResult;
  assert.equal(result.ok, expectedExit === 0);
  for (const name of ['connectivity', 'tls', 'auth', 'namespace', 'codec']) {
    assert.ok(result.checks[name]);
    assert.ok(['pass', 'fail', 'skip'].includes(result.checks[name]!.status));
    assert.ok(result.checks[name]!.message.length > 0);
  }
}

async function verifyProfileDoctor() {
  const ownedDirectory = fileURLToPath(
    new URL('../../.toolkit/', import.meta.url),
  );
  await mkdir(ownedDirectory, { recursive: true });
  const directory = await mkdtemp(join(ownedDirectory, 'profile-doctor-'));
  const profilesDirectory = join(directory, 'profiles');
  const profileFile = join(profilesDirectory, 'profiles.json');
  const bearerTokenFile = join(profilesDirectory, 'token');
  const codecBearerTokenFile = join(profilesDirectory, 'codec-token');
  const keyFile = join(profilesDirectory, 'codec.key');
  await mkdir(profilesDirectory);
  await writeFile(bearerTokenFile, 'fixture-token\n', { mode: 0o600 });
  await writeFile(codecBearerTokenFile, 'codec-token\n', { mode: 0o600 });
  await writeFile(keyFile, randomUUID().padEnd(32, '0').slice(0, 32), {
    mode: 0o600,
  });

  const namespace = `fixture-profile-${randomUUID()}`;
  await using codec = await startConfiguredCodecServer({ keyFile, port: 0 });
  await using server = await startTemporalServer([namespace]);
  const connection = await Connection.connect({ address: server.address });
  const client = new Client({ connection, namespace });
  const workflowId = `${namespace}-seed`;
  try {
    await client.workflow.start('probeWorkflow', {
      workflowId,
      taskQueue: `${namespace}-offline`,
      args: [],
    });
    await writeFile(
      profileFile,
      JSON.stringify({
        profiles: {
          local: {
            address: server.address,
            namespace,
            context: 'fixture',
            tls: false,
            bearerTokenFile: 'token',
            codecEndpoint: codec.address,
            codecBearerTokenFile: 'codec-token',
          },
          unauthenticated: { address: server.address, namespace },
          missingCredential: {
            address: server.address,
            namespace,
            bearerTokenFile: 'absent',
          },
        },
      }),
    );

    const profileArguments = [
      '--profiles-file',
      relative(process.cwd(), profileFile),
      '--profile',
      'local',
    ];
    const healthy = await run(['doctor', ...profileArguments]);
    const standaloneCheck = await run(['check', ...profileArguments], mcpEntry);
    assert.equal(
      standaloneCheck.exit,
      0,
      JSON.stringify(standaloneCheck.output),
    );
    const check = z
      .object({ ok: z.literal(true), doctor: doctorOperation.output })
      .parse(standaloneCheck.output);
    assert.deepEqual(check.doctor, healthy.output);
    assert.equal(healthy.exit, 0);
    doctor(healthy.output, 0);
    assert.equal(
      doctorOperation.output.parse(healthy.output).checks.auth.status,
      'pass',
    );
    assert.equal(
      (healthy.output as DoctorResult).checks.namespace!.status,
      'pass',
    );
    assert.equal((healthy.output as DoctorResult).checks.codec!.status, 'pass');

    const withoutCredentials = [
      '--profiles-file',
      profileFile,
      '--profile',
      'unauthenticated',
    ];
    const missingCredential = await run([
      'doctor',
      '--profiles-file',
      profileFile,
      '--profile',
      'missingCredential',
    ]);
    assert.equal(missingCredential.exit, 1);
    assert.equal(
      doctorOperation.output.parse(missingCredential.output).checks.auth.status,
      'fail',
    );
    await assert.rejects(
      execute(process.execPath, [
        operatorEntry,
        'doctor',
        ...profileArguments,
        '--address',
        await unusedAddress(),
      ]),
      /explicit credential file/,
    );
    const overrides = [
      ...profileArguments,
      '--namespace',
      namespace,
      '--context',
      'override',
    ];
    const cli = cliInvoker(overrides);
    const mcp = await mcpInvoker(overrides);
    try {
      const input = {
        selector: {
          kind: 'workflow-chain',
          namespace,
          workflowId,
          connectionId: 'override',
        },
      };
      assert.equal((await cli('workflow.describe', input)).error, null);
      const bundled = await mcp.invoke('workflow.describe', input);
      assert.equal(bundled.error, null);
      const standalone = await mcpInvoker(overrides, [mcpEntry]);
      try {
        assert.deepEqual(
          await standalone.invoke('workflow.describe', input),
          bundled,
        );
        const forbidden = await standalone.invoke('workflow.describe', {
          selector: { ...input.selector, namespace: 'foreign-namespace' },
        });
        assert.equal(forbidden.error?.code, 'FORBIDDEN');
      } finally {
        await standalone.close();
      }
      const encodedWorkflowId = `${workflowId}-encoded`;
      const started = await cli('workflow.start', {
        namespace,
        workflowId: encodedWorkflowId,
        workflowType: 'probeWorkflow',
        taskQueue: `${namespace}-offline`,
        requestId: randomUUID(),
        arguments: { encoding: 'application', values: ['secure fixture'] },
      });
      assert.equal(started.error, null);
      const { execution } = workflowOperations.start.output
        .omit({ observation: true })
        .parse(started.data);
      const stored = await client.workflow
        .getHandle(execution.workflowId, execution.runId)
        .fetchHistory();
      assert.equal(
        Buffer.from(
          stored.events?.[0]?.workflowExecutionStartedEventAttributes?.input
            ?.payloads?.[0]?.metadata?.encoding ?? [],
        ).toString(),
        'binary/toolkit-aes-gcm',
      );
    } finally {
      await mcp.close();
    }

    const missingNamespace = await run([
      'doctor',
      ...profileArguments,
      '--namespace',
      `${namespace}-missing`,
    ]);
    assert.equal(missingNamespace.exit, 1);
    doctor(missingNamespace.output, 1);
    assert.equal(
      (missingNamespace.output as DoctorResult).checks.namespace!.status,
      'fail',
    );

    const unreachable = await run([
      'doctor',
      ...withoutCredentials,
      '--address',
      await unusedAddress(),
    ]);
    assert.equal(unreachable.exit, 1);
    doctor(unreachable.output, 1);
    assert.equal(
      (unreachable.output as DoctorResult).checks.connectivity!.status,
      'fail',
    );

    const tlsMismatch = await run(['doctor', ...withoutCredentials, '--tls']);
    assert.equal(tlsMismatch.exit, 1);
    doctor(tlsMismatch.output, 1);
    assert.equal(
      (tlsMismatch.output as DoctorResult).checks.tls!.status,
      'fail',
    );

    const encoded = await fetch(`${codec.address}/encode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-namespace': namespace },
      body: JSON.stringify({
        payloads: [
          {
            metadata: {
              encoding: Buffer.from('json/plain').toString('base64'),
            },
            data: Buffer.from('profile-doctor').toString('base64'),
          },
        ],
      }),
    });
    assert.equal(encoded.status, 200);
    const encodedPayload = ((await encoded.json()) as { payloads: unknown[] })
      .payloads[0];
    const decoded = await fetch(`${codec.address}/decode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-namespace': namespace },
      body: JSON.stringify({ payloads: [encodedPayload] }),
    });
    assert.equal(decoded.status, 200);
    assert.deepEqual(
      ((await decoded.json()) as { payloads: [{ data: string }] }).payloads[0],
      {
        metadata: { encoding: Buffer.from('json/plain').toString('base64') },
        data: Buffer.from('profile-doctor').toString('base64'),
      },
    );

    const modulePath = join(directory, 'host.mjs');
    await writeFile(
      modulePath,
      `
      import { createLocalOperatorHost } from ${JSON.stringify(import.meta.resolve('sempiternal-web/server'))};
      export default () => ({
        identity: 'host-fixture',
        host: createLocalOperatorHost({ codecs: { fixture: { keyFile: ${JSON.stringify(keyFile)}, port: 0 } } }),
      });
    `,
    );
    const shared = new McpClient({ name: 'profile-doctor', version: '1' });
    try {
      await shared.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [
            operatorEntry,
            'mcp',
            ...profileArguments,
            '--cluster',
            '--module',
            modulePath,
          ],
        }),
      );
      async function call(name: string, input: Record<string, unknown>) {
        const result = await shared.callTool({
          name: `temporal_${name.replaceAll('.', '_')}`,
          arguments: input,
        });
        return successSchema.parse(result.structuredContent).data;
      }
      const diagnostics = doctorOperation.output.parse(
        await call('connection.doctor', { namespace }),
      );
      assert.equal(diagnostics.checks.auth.status, 'pass');
      assert.equal(diagnostics.checks.namespace.status, 'pass');
      assert.deepEqual(await call('host.codec.status', { preset: 'fixture' }), {
        state: 'closed',
      });
      assert.equal(
        hostOperations.codecStart.output.parse(
          await call('host.codec.start', { preset: 'fixture' }),
        ).state,
        'running',
      );
      assert.equal(
        hostOperations.codecStatus.output.parse(
          await call('host.codec.status', { preset: 'fixture' }),
        ).state,
        'running',
      );
      assert.deepEqual(await call('host.codec.stop', { preset: 'fixture' }), {
        state: 'closed',
      });
    } finally {
      await shared.close();
    }

    const scope = { connectionId: 'fixture', authorizationKey: randomUUID() };
    await using host = createLocalOperatorHost({
      servers: {
        fixture: {
          namespaces: [namespace],
          options: { serverExecutable: await toolkitExecutable() },
        },
      },
    });
    const { executor } = createTemporalOperator(client, {
      identity: 'host-fixture',
      host,
      doctor: (selected, { signal }) =>
        diagnoseTemporalConnection({
          address: server.address,
          tls: false,
          namespace: selected,
          signal,
        }),
    });
    const origin = 'http://profile-doctor.invalid';
    const handler = createHttpHandler({
      origin,
      executor,
      authenticate: () => ({
        principal: 'test',
        scope,
        authorize: ({ resource }) =>
          resource.kind === 'connection' ||
          ('namespace' in resource && resource.namespace === namespace)
            ? 'allowed'
            : 'forbidden',
      }),
    });
    const http = createHttpTransport({
      endpoint: origin + '/temporal',
      context: scope,
      headers: () => ({ origin }),
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const diagnostics = await http.execute(doctorOperation, { namespace });
    assert.equal(diagnostics.checks.auth.status, 'pass');
    assert.equal(diagnostics.checks.namespace.status, 'pass');
    assert.ok(
      (await http.execute(schemaOperation, { namespace })).some(
        ({ descriptor }) => descriptor.id === 'host.server.start',
      ),
    );
    await assert.rejects(
      http.execute(doctorOperation, { namespace: 'other' }),
      /denied/i,
    );
    const preset = { preset: 'fixture' };
    assert.equal(
      (await http.execute(hostOperations.serverStart, preset)).state,
      'running',
    );
    assert.equal(
      (await http.execute(hostOperations.serverStatus, preset)).state,
      'running',
    );
    const forwarded = createTemporalOperator(client, {
      identity: 'forwarding-client',
      host: { handlers: forwardHostOperations(http, ['serverStop']) },
    });
    const stopped = await forwarded.executor.execute(
      hostOperations.serverStop.descriptor.id,
      preset,
      scope,
      { principal: 'test', scope, authorize: () => 'allowed' },
    );
    assert.ok(stopped.ok);
    assert.deepEqual(stopped.data, { state: 'closed' });
    assert.deepEqual(await http.execute(hostOperations.serverStatus, preset), {
      state: 'closed',
    });

    await verifyServerConfigurationParity(
      directory,
      client,
      profileArguments,
      await toolkitExecutable(),
    );

    console.log(
      JSON.stringify(
        {
          profile: 'profile-doctor',
          healthy: true,
          cliAndMcp: true,
          codecRoundTrip: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await connection.close();
    await rm(directory, { recursive: true, force: true });
  }
}

await verifyProfileDoctor();

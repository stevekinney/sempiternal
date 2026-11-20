import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import Long from 'long';
import { recordedAttribution, workflowOperations } from 'temporal-integration';
import type { WorkflowExecution } from 'temporal-integration';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import { verifyArchival } from './archival-assertions.ts';
import { operationErrorMatches, until } from './environment.ts';
import { fixtureTransport } from './workflow-assertions.ts';

const execute = promisify(execFile);
const docker = async (...arguments_: string[]) =>
  (await execute('docker', arguments_)).stdout.trim();

async function verifyServiceAuthentication() {
  const id = randomUUID();
  const enabled = `toolkit-auth-enabled-${id}`;
  const disabled = `toolkit-auth-disabled-${id}`;
  const output = fileURLToPath(new URL('../../.toolkit/', import.meta.url));
  await mkdir(output, { recursive: true });
  const directory = await mkdtemp(join(output, 'service-auth-'));
  const connections: Connection[] = [];
  const failures: unknown[] = [];
  let container: string | undefined;
  try {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const keyId = randomUUID();
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = (subject: string, permissions: string[], expiresIn = 120) => {
      const header = encode({ alg: 'RS256', kid: keyId });
      const claims = encode({
        sub: subject,
        permissions,
        exp: Math.floor(Date.now() / 1000) + expiresIn,
      });
      const unsigned = `${header}.${claims}`;
      const signature = sign(
        'RSA-SHA256',
        Buffer.from(unsigned),
        privateKey,
      ).toString('base64url');
      return `${unsigned}.${signature}`;
    };
    await Promise.all([
      copyFile(
        new URL('./authenticated-server.yaml', import.meta.url),
        join(directory, 'server.yaml'),
      ),
      writeFile(
        join(directory, 'jwks.json'),
        JSON.stringify({
          keys: [
            {
              ...publicKey.export({ format: 'jwk' }),
              kid: keyId,
              alg: 'RS256',
              use: 'sig',
            },
          ],
        }),
      ),
      writeFile(
        join(directory, 'dynamic.yaml'),
        `frontend.enablePrincipalPropagation:
  - value: true
    constraints:
      namespace: ${enabled}
system.namespaceMinRetentionLocal:
  - value: 1s
history.archivalProcessorArchiveDelay:
  - value: 0s
history.retentionTimerJitterDuration:
  - value: 0s
`,
      ),
    ]);
    container = await docker(
      'run',
      '--detach',
      '--name',
      `toolkit-auth-${id}`,
      '--publish',
      '127.0.0.1::7233',
      '--mount',
      `type=bind,source=${directory},target=/fixture,readonly`,
      '--entrypoint',
      'temporal-server',
      toolchain.temporalServerImage,
      '--config-file',
      '/fixture/server.yaml',
      'start',
      '--service',
      'frontend',
      '--service',
      'internal-frontend',
      '--service',
      'history',
      '--service',
      'matching',
      '--service',
      'worker',
    );
    const address = await docker('port', container, '7233/tcp');
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    const connect = (apiKey?: () => string) => {
      const connection = Connection.lazy({
        address,
        apiKey,
        tls: false,
        interceptors: [],
      });
      connections.push(connection);
      return new Client({ connection });
    };
    const admin = connect(() =>
      token('fixture-admin', ['temporal-system:admin']),
    );
    await until(
      'authenticated frontend readiness',
      async (signal) => {
        try {
          return await admin.connection.withAbortSignal(signal, () =>
            admin.workflowService.getSystemInfo({}),
          );
        } catch (error) {
          if (
            typeof error === 'object' &&
            error &&
            'code' in error &&
            error.code === 14
          )
            return undefined;
          throw error;
        }
      },
      (information) => information?.serverVersion === toolchain.temporalServer,
    );
    for (const namespace of [enabled, disabled]) {
      await admin.connection.withDeadline(Date.now() + 10_000, () =>
        admin.workflowService.registerNamespace({
          namespace,
          workflowExecutionRetentionPeriod: {
            seconds: Long.fromNumber(86_400),
          },
        }),
      );
    }

    const principal = 'fixture-authorized-actor';
    const caller = connect(() =>
      token(principal, [`${enabled}:write`, `${disabled}:write`]),
    );
    const observations: {
      execution: WorkflowExecution;
      principalAvailable: boolean;
      clientIdentity: string | undefined;
    }[] = [];
    for (const namespace of [enabled, disabled]) {
      const transport = fixtureTransport(caller, namespace);
      const { execution } = await transport.execute(workflowOperations.start, {
        namespace,
        workflowId: `${namespace}-workflow`,
        workflowType: 'probeWorkflow',
        taskQueue: `${namespace}-offline`,
        requestId: randomUUID(),
        arguments: { encoding: 'application', values: ['fixture'] },
        executionTimeout: { seconds: '60', nanos: 0 },
      });
      const history = await transport.execute(workflowOperations.history, {
        execution,
      });
      const [event] = history.entries;
      assert.ok(event);
      const attribution = recordedAttribution(event, execution, Date.now());
      assert.equal(attribution.evidence.origin, 'history');
      assert.equal(attribution.evidence.eventId, '1');
      assert.equal(attribution.clientIdentity, 'toolkit-fixture');
      assert.equal(attribution.principalAvailable, namespace === enabled);
      assert.deepEqual(
        attribution.principal,
        namespace === enabled ? { type: 'jwt', name: principal } : undefined,
      );
      observations.push({
        execution,
        principalAvailable: attribution.principalAvailable,
        clientIdentity: attribution.clientIdentity,
      });
    }

    const [protectedRun, otherRun] = observations;
    assert.ok(protectedRun && otherRun);
    const expired = connect(() => token(principal, [`${enabled}:read`], -60));
    const restricted = connect(() =>
      token('fixture-namespace-reader', [`${enabled}:read`]),
    );
    for (const client of [connect(), expired]) {
      await assert.rejects(
        fixtureTransport(client, enabled).execute(workflowOperations.history, {
          execution: protectedRun.execution,
        }),
        operationErrorMatches('FORBIDDEN'),
      );
    }
    assert.ok(
      (
        await fixtureTransport(restricted, enabled).execute(
          workflowOperations.history,
          { execution: protectedRun.execution },
        )
      ).entries.length > 0,
    );
    await assert.rejects(
      fixtureTransport(restricted, disabled).execute(
        workflowOperations.history,
        { execution: otherRun.execution },
      ),
      operationErrorMatches('FORBIDDEN'),
    );

    const archival = await verifyArchival(
      admin,
      `toolkit-archive-${id}`,
      disabled,
    );
    console.log(
      JSON.stringify(
        {
          profile: 'service-authentication',
          temporalServer: toolchain.temporalServer,
          observations,
          expiredDenied: true,
          anonymousDenied: true,
          namespaceGrantEnforced: true,
          archival,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    failures.push(error);
  }
  const closed = await Promise.allSettled(
    connections.map(async (connection) => connection.close()),
  );
  for (const result of closed) {
    if (result.status === 'rejected') failures.push(result.reason);
  }
  try {
    if (container) await docker('rm', '--force', container);
  } catch (error) {
    failures.push(error);
  }
  try {
    await rm(directory, { recursive: true, force: true });
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(failures, 'Service authentication fixture failed');
}

await verifyServiceAuthentication();

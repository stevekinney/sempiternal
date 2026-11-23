import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Client, Connection, type ConnectionOptions } from '@temporalio/client';
import Long from 'long';
import { z } from 'zod';
import { issueFixtureToken, startOidcFixture } from '../oidc/provider.ts';
import { toolkitExecutable } from '../../tooling/temporal-server.ts';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import { verifyRemoteOidcAtFrontend } from './remote-oidc.ts';
import { createFixtureCertificate } from './tls-forwarder.ts';

const execute = promisify(execFile);
const docker = async (...args: string[]) =>
  (await execute('docker', args)).stdout.trim();
const image = `temporalio/server:${toolchain.temporalServer}`;
const namespace = 'official-oidc';
const audience = 'urn:temporal:fixture';
const serverName = 'official-temporal.fixture.test';
const internalName = 'internal-temporal.fixture.test';

async function availablePort() {
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const address = reservation.address();
  assert.ok(address && typeof address !== 'string');
  reservation.close();
  await once(reservation, 'close');
  return address.port;
}

function service(port: number, membershipPort: number) {
  return { rpc: { grpcPort: port, membershipPort, bindOnIP: '0.0.0.0' } };
}

function serverTls(
  identity: { cert: string; key: string },
  clientCAs: string[],
) {
  return {
    certFile: `/fixture/${basename(identity.cert)}`,
    keyFile: `/fixture/${basename(identity.key)}`,
    requireClientAuth: true,
    clientCaFiles: clientCAs.map((file) => `/fixture/${basename(file)}`),
  };
}

async function connectWhenReady(container: string, options: ConnectionOptions) {
  const deadline = AbortSignal.timeout(30_000);
  let lastError: unknown;
  while (!deadline.aborted) {
    try {
      return await Connection.connect({ ...options, connectTimeout: 1000 });
    } catch (error) {
      if (
        (await docker(
          'inspect',
          '--format',
          '{{.State.Running}}',
          container,
        )) !== 'true'
      )
        throw new Error(
          'The official Temporal container stopped before readiness.',
          { cause: error },
        );
      lastError = error;
      await setTimeout(200);
    }
  }
  throw new Error('The official Temporal frontend did not become ready.', {
    cause: lastError,
  });
}

async function run() {
  const directory = await mkdtemp(
    join(tmpdir(), 'sempiternal-container-oidc-'),
  );
  const configurationDirectory = join(directory, 'container');
  const container = `sempiternal-oidc-${randomUUID().slice(0, 12)}`;
  let created = false;
  let issuer: Awaited<ReturnType<typeof startOidcFixture>> | undefined;
  try {
    const [uiPort, server, internal, ui, gateway] = await Promise.all([
      availablePort(),
      createFixtureCertificate(directory, serverName),
      createFixtureCertificate(directory, internalName),
      createFixtureCertificate(directory, 'official-ui.fixture.test'),
      createFixtureCertificate(directory, 'official-mcp.fixture.test'),
    ]);
    await mkdir(configurationDirectory, { mode: 0o700 });
    await Promise.all(
      [
        server.cert,
        server.key,
        internal.cert,
        internal.key,
        ui.cert,
        gateway.cert,
      ].map((path) =>
        copyFile(path, join(configurationDirectory, basename(path))),
      ),
    );
    const webSecret = randomUUID();
    issuer = await startOidcFixture({
      temporalNamespace: namespace,
      webRedirect: new URL(`http://127.0.0.1:${uiPort}/auth/sso/callback`),
      webSecret,
    });
    const temporalIssuer = issuer;
    const discovery = z
      .object({ issuer: z.url(), jwks_uri: z.url() })
      .parse(
        await (
          await fetch(
            new URL('/.well-known/openid-configuration', issuer.issuer),
          )
        ).json(),
      );
    const keys = await fetch(discovery.jwks_uri);
    assert.ok(keys.ok);
    const uiOIDCConfig = join(directory, 'ui-oidc.json');
    await Promise.all([
      writeFile(
        join(configurationDirectory, 'temporal-jwks.json'),
        await keys.text(),
        {
          mode: 0o600,
        },
      ),
      writeFile(
        uiOIDCConfig,
        JSON.stringify({
          providerUrl: discovery.issuer,
          clientId: issuer.webClientId,
          clientSecret: webSecret,
          scopes: ['openid', 'offline_access', 'temporal'],
        }),
        { mode: 0o600 },
      ),
      writeFile(join(configurationDirectory, 'dynamic.yaml'), '{}\n'),
    ]);
    await writeFile(
      join(configurationDirectory, 'server.yaml'),
      JSON.stringify({
        log: { stdout: true, level: 'warn' },
        persistence: {
          defaultStore: 'sqlite',
          visibilityStore: 'sqlite',
          numHistoryShards: 1,
          datastores: {
            sqlite: {
              sql: {
                pluginName: 'sqlite',
                connectAddr: 'localhost',
                connectProtocol: 'tcp',
                databaseName: '/tmp/temporal-fixture.sqlite',
                connectAttributes: {
                  mode: 'rwc',
                  setup: 'true',
                  journal_mode: 'wal',
                },
                maxConns: 1,
                maxIdleConns: 1,
              },
            },
          },
        },
        global: {
          membership: { broadcastAddress: '127.0.0.1' },
          authorization: {
            authorizer: 'default',
            claimMapper: 'default',
            audience,
            jwtKeyProvider: {
              keySourceURIs: ['file:///fixture/temporal-jwks.json'],
            },
          },
          tls: {
            internode: {
              server: serverTls(internal, [internal.cert]),
              client: {
                serverName: internalName,
                rootCaFiles: [`/fixture/${basename(internal.cert)}`],
              },
            },
            frontend: { server: serverTls(server, [ui.cert, gateway.cert]) },
          },
        },
        services: {
          frontend: service(7233, 6933),
          'internal-frontend': service(7236, 6936),
          history: service(7234, 6934),
          matching: service(7235, 6935),
          worker: service(7239, 6939),
        },
        clusterMetadata: {
          enableGlobalNamespace: false,
          failoverVersionIncrement: 10,
          masterClusterName: 'active',
          currentClusterName: 'active',
          clusterInformation: {
            active: {
              enabled: true,
              initialFailoverVersion: 1,
              rpcAddress: '127.0.0.1:7233',
            },
          },
        },
        dcRedirectionPolicy: { policy: 'noop' },
        dynamicConfigClient: {
          filepath: '/fixture/dynamic.yaml',
          pollInterval: '10s',
        },
      }),
      { mode: 0o600 },
    );
    await docker(
      'create',
      '--name',
      container,
      '--user',
      `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      '--env',
      'USER=temporal-fixture',
      '--env',
      'HOME=/tmp',
      '--publish',
      '127.0.0.1::7233',
      '--publish',
      '127.0.0.1::7236',
      '--mount',
      `type=bind,src=${configurationDirectory},target=/fixture,readonly`,
      '--entrypoint',
      'temporal-server',
      image,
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
    created = true;
    await docker('start', container);
    const address = await docker('port', container, '7233/tcp');
    const internalAddress = await docker('port', container, '7236/tcp');
    const internalCert = await readFile(internal.cert);
    const bootstrap = await connectWhenReady(container, {
      address: internalAddress,
      tls: {
        serverNameOverride: internalName,
        serverRootCACertificate: internalCert,
        clientCertPair: {
          crt: internalCert,
          key: await readFile(internal.key),
        },
      },
      interceptors: [],
    });
    try {
      await bootstrap.workflowService.registerNamespace({
        namespace,
        workflowExecutionRetentionPeriod: { seconds: Long.fromInt(86_400) },
      });
    } finally {
      await bootstrap.close();
    }
    const readTemporalToken = () =>
      issueFixtureToken(temporalIssuer, audience, 'temporal');
    const serverRootCACertificate = await readFile(server.cert);
    const seed = await connectWhenReady(container, {
      address,
      apiKey: await readTemporalToken(),
      interceptors: [],
      tls: {
        serverNameOverride: serverName,
        serverRootCACertificate,
        clientCertPair: {
          crt: await readFile(ui.cert),
          key: await readFile(ui.key),
        },
      },
    });
    try {
      assert.equal(
        (await seed.workflowService.getSystemInfo({})).serverVersion,
        toolchain.temporalServer,
      );
      await assert.rejects(async () => {
        const withoutCertificate = await Connection.connect({
          address,
          connectTimeout: 1000,
          tls: { serverNameOverride: serverName, serverRootCACertificate },
        });
        await withoutCertificate.close();
      });
      const workflowId = `official-oidc-${randomUUID()}`;
      const workflow = await new Client({
        connection: seed,
        namespace,
      }).workflow.start('OfficialOidcProbe', {
        workflowId,
        taskQueue: 'official-oidc-offline',
      });
      const { runId } = await workflow.describe();
      await verifyRemoteOidcAtFrontend(
        {
          binary:
            process.env.TEMPORAL_NATIVE_EXECUTABLE ??
            (await toolkitExecutable()),
          directory,
          namespace,
          workflowId,
          runId,
          readTemporalToken,
          uiPort,
          uiOIDCConfig,
        },
        { address, serverName, ca: server.cert, ui, gateway },
      );
    } finally {
      await seed.close();
    }
    console.log(
      `Verified standalone OIDC UI and HTTPS MCP against ${image} with native mTLS and JWT authorization.`,
    );
  } catch (error) {
    if (created) {
      const log = await execute('docker', ['logs', '--tail', '30', container]);
      process.stderr.write(log.stdout + log.stderr);
    }
    throw error;
  } finally {
    try {
      if (created)
        await execute('docker', ['rm', '--force', '--volumes', container]);
    } finally {
      try {
        await issuer?.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  }
}

await run();

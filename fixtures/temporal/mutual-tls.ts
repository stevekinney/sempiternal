import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  doctorOperation,
  successSchema,
  workflowOperations,
} from 'temporal-web';
import { createHttpTransport } from 'temporal-web/http';
import {
  connectTemporal,
  createHttpHandler,
  createTemporalOperator,
  diagnoseTemporalConnection,
  readOperatorTls,
  resolveOperatorConnection,
  withConfiguredTemporalOperator,
} from 'temporal-web/server';
import { mcpEntry, operatorEntry } from '../../tooling/temporal-server.ts';
import { startTemporalServer } from './environment.ts';
import { cliInvoker, mcpInvoker } from './parity-transports.ts';
import { createSvelteParity } from './svelte-operator-parity.ts';
import { withTlsForwarder } from './tls-forwarder.ts';

const execute = promisify(execFile);
const serverName = 'temporal.fixture.test';

async function certificate(directory: string, name: string) {
  const configuration = join(directory, `${name}.cnf`);
  const cert = join(directory, `${name}.pem`);
  const key = join(directory, `${name}.key`);
  await writeFile(
    configuration,
    `[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=extensions\n[dn]\nCN=${name}\n[extensions]\nsubjectAltName=DNS:${name}\nbasicConstraints=critical,CA:true\n`,
  );
  await execute('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-config',
    configuration,
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  return { cert, key };
}

const directory = await mkdtemp(join(tmpdir(), 'temporal-mtls-'));
const namespace = 'mutual-tls';
const workflowId = `mutual-tls-${randomUUID()}`;
try {
  const [serverIdentity, clientIdentity] = await Promise.all([
    certificate(directory, serverName),
    certificate(directory, 'operator.fixture.test'),
  ]);
  await using temporal = await startTemporalServer([namespace], {
    serverExecutable: process.env.TEMPORAL_NATIVE_EXECUTABLE,
    async seed({ client }) {
      await client.workflow.start('mutualTlsProbe', {
        workflowId,
        taskQueue: 'offline',
      });
    },
  });
  await withTlsForwarder(
    temporal.address,
    {
      key: await readFile(serverIdentity.key),
      cert: await readFile(serverIdentity.cert),
      ca: await readFile(clientIdentity.cert),
      requestCert: true,
      rejectUnauthorized: true,
    },
    async (address) => {
      const profilesFile = join(directory, 'profiles.json');
      const profile = {
        address,
        namespace,
        context: 'mutual-tls',
        tlsCertPath: 'operator.fixture.test.pem',
        tlsKeyPath: 'operator.fixture.test.key',
        tlsCaPath: 'temporal.fixture.test.pem',
        tlsServerName: serverName,
      };
      await writeFile(
        profilesFile,
        JSON.stringify({ profiles: { mutual: profile } }),
      );
      const settings = await resolveOperatorConnection({
        profile: 'mutual',
        profilesFile,
      });
      assert.equal(settings.tls, true);
      assert.equal(settings.tlsKeyPath, clientIdentity.key);
      const tls = await readOperatorTls(settings);
      assert.ok(typeof tls === 'object');
      const noClient = await diagnoseTemporalConnection({
        address,
        namespace,
        tls: {
          serverRootCACertificate: await readFile(serverIdentity.cert),
          serverNameOverride: serverName,
        },
      });
      assert.equal(noClient.ok, false);
      const wrongServer = await diagnoseTemporalConnection({
        address,
        namespace,
        tls: { ...tls, serverNameOverride: 'other.fixture.test' },
      });
      assert.equal(wrongServer.checks.tls.status, 'fail');
      assert.equal(wrongServer.checks.auth.status, 'skip');
      const wrongTrust = await diagnoseTemporalConnection({
        address,
        namespace,
        tls: {
          ...tls,
          serverRootCACertificate: await readFile(clientIdentity.cert),
        },
      });
      assert.equal(wrongTrust.checks.tls.status, 'fail');
      await assert.rejects(
        resolveOperatorConnection({
          profile: 'mutual',
          profilesFile,
          address: 'other.example.test:7233',
        }),
        /explicit TLS client certificate/,
      );
      await assert.rejects(
        resolveOperatorConnection({
          profile: 'mutual',
          profilesFile,
          tlsServerName: 'other.example.test',
        }),
        /explicit TLS client certificate/,
      );
      await assert.rejects(
        resolveOperatorConnection({ tlsCertPath: clientIdentity.cert }),
        /certificate and key together/,
      );
      await assert.rejects(
        resolveOperatorConnection({ ...profile, tls: false }),
        /TLS must be enabled/,
      );
      await assert.rejects(
        readOperatorTls({ ...settings, tlsKeyPath: serverIdentity.key }),
        /Could not load the configured TLS certificate, key, or CA/,
      );

      const flags = [
        '--profile',
        'mutual',
        '--profiles-file',
        profilesFile,
        '--context',
        settings.context,
        '--namespace',
        namespace,
      ];
      const input = {
        selector: {
          kind: 'workflow-chain' as const,
          namespace,
          workflowId,
          connectionId: settings.context,
        },
      };
      const read = workflowOperations.describe;
      const library = await withConfiguredTemporalOperator(
        settings,
        {},
        async ({ execute }) =>
          read.output.parse(
            successSchema.parse(await execute(read.descriptor.id, input)).data,
          ),
      );
      assert.equal(library.execution.workflowId, workflowId);
      const cli = await cliInvoker(flags)('workflow.describe', input);
      assert.equal(cli.error, null);
      // Compare the serialized contract at the transport boundary. Node results can retain undefined fields.
      const serializedLibrary = read.output.parse(
        JSON.parse(JSON.stringify(library)),
      );
      const { observation: _observation, ...libraryResult } = serializedLibrary;
      assert.deepEqual(cli.data, libraryResult);
      for (const launcher of [[mcpEntry], [operatorEntry, 'mcp']]) {
        const mcp = await mcpInvoker(flags, launcher);
        try {
          assert.deepEqual(await mcp.invoke('workflow.describe', input), cli);
        } finally {
          await mcp.close();
        }
      }

      const { stdout } = await execute(process.execPath, [
        operatorEntry,
        'doctor',
        ...flags,
      ]);
      const diagnostics = doctorOperation.output.parse(JSON.parse(stdout));
      assert.equal(diagnostics.checks.tls.status, 'pass');
      assert.equal(diagnostics.checks.auth.status, 'pass');
      assert.equal(diagnostics.ok, true);
      const readiness = await execute(process.execPath, [
        mcpEntry,
        'check',
        ...flags,
      ]);
      assert.deepEqual(JSON.parse(readiness.stdout).doctor, diagnostics);
      const explicit = await cliInvoker([
        '--address',
        address,
        '--namespace',
        namespace,
        '--context',
        settings.context,
        '--tls-cert-path',
        clientIdentity.cert,
        '--tls-key-path',
        clientIdentity.key,
        '--tls-ca-path',
        serverIdentity.cert,
        '--tls-server-name',
        serverName,
      ])('workflow.describe', input);
      assert.deepEqual(explicit, cli);

      const gateway = await connectTemporal({ address, tls });
      try {
        const scope = {
          connectionId: settings.context,
          authorizationKey: randomUUID(),
        };
        const { executor } = createTemporalOperator(gateway.client, {
          identity: 'mutual-tls-gateway',
          doctor: (namespace, { signal }) =>
            diagnoseTemporalConnection({ address, namespace, tls, signal }),
        });
        const request = {
          scope,
          principal: 'mutual-tls-gateway',
          authorize: () => 'allowed' as const,
        };
        const origin = 'https://gateway.fixture.test';
        const handler = createHttpHandler({
          origin,
          executor,
          authenticate: () => request,
        });
        const web = createHttpTransport({
          endpoint: origin + '/temporal',
          context: scope,
          headers: () => ({ origin }),
          fetch: (input, init) => handler(new Request(input, init)),
        });
        assert.deepEqual(await web.execute(read, input), serializedLibrary);
        assert.deepEqual(
          await web.execute(doctorOperation, { namespace }),
          diagnostics,
        );
        const svelte = await createSvelteParity(scope, (id, input) =>
          executor.execute(id, input, scope, request),
        );
        assert.deepEqual(await svelte.read(read, input), serializedLibrary);
        assert.deepEqual(
          await svelte.read(doctorOperation, { namespace }),
          diagnostics,
        );
      } finally {
        await gateway.close();
      }
    },
  );
  console.log(
    'Verified mutual TLS through the library, CLI, MCP, Web, and Svelte.',
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}

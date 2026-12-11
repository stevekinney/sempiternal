import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  checkMcpReadiness,
  createMcpLaunchConfiguration,
  probeMcpReadiness,
} from '../src/mcp-bootstrap.js';

const settings = {
  address: '127.0.0.1:7233',
  namespace: 'default',
  context: 'local',
  tls: false,
  cluster: false,
  profile: 'local',
  bearerTokenFile: '/private/token',
  codecEndpoint: 'http://127.0.0.1:8081',
  codecBearerTokenFile: '/private/codec-token',
};
const healthyDoctor = {
  ok: true,
  checks: Object.fromEntries(
    ['connectivity', 'tls', 'auth', 'namespace', 'codec'].map((name) => [
      name,
      { status: 'pass', message: `${name} is available` },
    ]),
  ),
};

test('the standalone binary emits an inspectable MCP launch configuration', () => {
  const result = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('../dist/cli.js', import.meta.url)),
      'configuration',
      '--address',
      '127.0.0.1:1',
      '--namespace',
      'fixture',
    ],
    { encoding: 'utf8' },
  );
  const configuration = JSON.parse(result);
  assert.equal(configuration.command, 'sempiternal-mcp');
  assert.deepEqual(configuration.args.slice(0, 4), [
    '--address',
    '127.0.0.1:1',
    '--namespace',
    'fixture',
  ]);
});

test('MCP launch configuration is inspectable without credential values or paths', () => {
  const configuration = createMcpLaunchConfiguration(
    settings,
    'sempiternal-mcp',
  );
  assert.deepEqual(configuration.args, [
    '--address',
    settings.address,
    '--namespace',
    settings.namespace,
    '--context',
    settings.context,
    '--codec-endpoint',
    settings.codecEndpoint,
    '--profile',
    settings.profile,
  ]);
  assert.deepEqual(configuration.credentials, {
    temporal: 'bearer-file',
    codec: 'bearer-file',
  });
  assert.deepEqual(configuration.requiredInputs, [
    '--bearer-token-file',
    '--codec-bearer-token-file',
  ]);
  assert.equal(JSON.stringify(configuration).includes('/private'), false);
  assert.equal(JSON.stringify(configuration).includes('super-secret'), false);
});

test('MCP launch configuration includes credential and profile paths only when explicitly requested', () => {
  const configuration = createMcpLaunchConfiguration(
    settings,
    'sempiternal-mcp',
    {
      includeCredentialPaths: true,
      profilesFile: '/private/profiles.json',
    },
  );
  assert.deepEqual(configuration.requiredInputs, []);
  assert.ok(configuration.args.includes('/private/token'));
  assert.ok(configuration.args.includes('/private/codec-token'));
  assert.ok(configuration.args.includes('/private/profiles.json'));
});

test('MCP readiness requires tools/list and a healthy doctor report', () => {
  const report = checkMcpReadiness({
    tools: [
      {
        name: 'temporal_workflow_start',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
      },
    ],
    doctor: healthyDoctor,
  });
  assert.equal(report.ok, true);
  assert.equal(report.handshake.status, 'pass');
  assert.equal(report.schema.status, 'pass');
  assert.equal(report.doctor.checks.codec.status, 'pass');
});

test('MCP readiness reports missing schema and doctor failure independently', () => {
  const report = checkMcpReadiness({
    tools: [{ name: 'temporal_workflow_describe' }],
    doctor: {
      ...healthyDoctor,
      ok: false,
      checks: {
        ...healthyDoctor.checks,
        codec: {
          status: 'fail',
          message: 'Codec endpoint unavailable',
          code: 'UNAVAILABLE',
        },
      },
    },
  });
  assert.equal(report.ok, false);
  assert.equal(report.handshake.status, 'pass');
  assert.equal(report.schema.status, 'fail');
  assert.equal(report.doctor.checks.codec.status, 'fail');
});

test('MCP readiness rejects a tool with the wrong contract identifiers', () => {
  const report = checkMcpReadiness({
    tools: [
      { name: 'temporal_workflow_start', inputSchema: { type: 'string' } },
    ],
    doctor: healthyDoctor,
  });
  assert.equal(report.ok, false);
  assert.equal(report.schema.status, 'fail');
});

test('MCP readiness probes the standalone binary over stdio and reports unavailable Temporal independently', async () => {
  const report = await probeMcpReadiness({
    command: process.execPath,
    args: [
      fileURLToPath(new URL('../dist/cli.js', import.meta.url)),
      '--address',
      '127.0.0.1:1',
      '--namespace',
      'default',
      '--context',
      'local',
      '--timeout',
      '1s',
    ],
    namespace: 'default',
    timeoutMs: 5_000,
  });
  assert.equal(report.ok, false);
  assert.equal(report.handshake.status, 'pass', JSON.stringify(report));
  assert.equal(report.schema.status, 'pass', JSON.stringify(report));
  assert.equal(report.doctor.ok, false);
  assert.equal(report.doctor.checks.connectivity.status, 'fail');
});

test('MCP launch configuration marks client TLS and omits PEM file paths by default', () => {
  const tlsSettings = {
    ...settings,
    tls: true,
    tlsCertPath: '/private/client.pem',
    tlsKeyPath: '/private/client.key',
    tlsCaPath: '/private/ca.pem',
    tlsServerName: 'temporal.example.test',
  };
  const redacted = createMcpLaunchConfiguration(tlsSettings, 'sempiternal-mcp');
  assert.equal(redacted.credentials.tls, 'client-certificate');
  assert.ok(redacted.args.includes('temporal.example.test'));
  assert.equal(JSON.stringify(redacted).includes('/private'), false);
  for (const flag of ['--tls-cert-path', '--tls-key-path', '--tls-ca-path']) {
    assert.ok(redacted.requiredInputs.includes(flag));
  }
  const configured = createMcpLaunchConfiguration(
    tlsSettings,
    'sempiternal-mcp',
    {
      includeCredentialPaths: true,
    },
  );
  assert.deepEqual(configured.requiredInputs, []);
  for (const path of [
    tlsSettings.tlsCertPath,
    tlsSettings.tlsKeyPath,
    tlsSettings.tlsCaPath,
  ]) {
    assert.ok(configured.args.includes(path));
  }
});

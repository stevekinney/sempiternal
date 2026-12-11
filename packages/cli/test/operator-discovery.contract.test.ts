import { workflowOperations } from 'sempiternal-web';
import { operatorToolDescription } from 'sempiternal-mcp';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const executable = fileURLToPath(
  new URL('../dist/operator-cli.js', import.meta.url),
);
const run = (...args: string[]) =>
  execFileSync(process.execPath, [executable, ...args], {
    encoding: 'utf8',
    maxBuffer: 12 * 1024 * 1024,
  });
const contract = z.object({
  descriptor: z.object({
    id: z.string(),
    inputSchemaId: z.string(),
    outputSchemaId: z.string(),
  }),
  inputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }),
  outputSchema: z.record(z.string(), z.unknown()),
});

test('leaf and group help resolve offline before profiles, endpoint, or module', () => {
  const directory = mkdtempSync(join(tmpdir(), 'temporal-discovery-'));
  try {
    const module = join(directory, 'invalid.mjs');
    writeFileSync(module, 'throw new Error("offline help loaded the module");');
    const options = [
      '--address',
      '127.0.0.1:1',
      '--profile',
      'absent',
      '--profiles-file',
      join(directory, 'missing.json'),
      '--module',
      module,
    ];
    const batch = run('batch', 'start', '--help', ...options);
    assert.match(batch, /^Usage: sempiternal batch start /);
    assert.match(batch, /Required JSON fields: .*jobId.*target/);
    assert.match(batch, /temporal\.batch\.start/);
    assert.match(run('workflow.start', '-h', ...options), /--request-id/);
    assert.match(run('history', 'corpus', '--help'), /Commands: capture/);
    assert.match(run('server', 'start', '--help'), /--shutdown-on-stdin-close/);
    assert.match(
      run('server', 'health', '--help'),
      /Operation: server\.health/,
    );
    const result = JSON.parse(
      run('help', 'search', 'reset', '--json', ...options),
    );
    assert.ok(
      z
        .array(z.object({ path: z.string() }))
        .parse(result)
        .some(({ path }) => path === 'workflow reset-plan'),
    );
    assert.throws(
      () => run('help', 'missing-command'),
      /Unknown Temporal command/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('schema retrieval and MCP discovery agree on operation identities', () => {
  const options = ['--profile', 'absent', '--module', '/unavailable/module.js'];
  const start = contract.parse(
    JSON.parse(run('schema', 'get', 'workflow.start', ...options)),
  );
  assert.equal(start.descriptor.inputSchemaId, 'workflow.start.input.v1');
  assert.ok('workflowId' in start.inputSchema.properties);
  const catalog = z
    .array(z.object({ descriptor: contract.shape.descriptor }))
    .parse(JSON.parse(run('schema', 'list', ...options)));
  const mcp = z
    .array(
      z.object({ tool: z.string(), descriptor: contract.shape.descriptor }),
    )
    .parse(JSON.parse(run('mcp', 'tools', ...options)));
  assert.equal(new Set(mcp.map(({ tool }) => tool)).size, mcp.length);
  assert.deepEqual(
    mcp.map(({ descriptor }) => descriptor),
    catalog.map(({ descriptor }) => descriptor),
  );
  assert.equal(
    mcp.find(({ descriptor }) => descriptor.id === 'workflow.start')?.tool,
    'temporal_workflow_start',
  );
  assert.ok(
    mcp.some(({ descriptor }) => descriptor.id === 'host.history.replay'),
  );
  // The application manifest read is defined in sempiternal-web outside the operator set, so the
  // catalog lists it explicitly; the operator reference is generated from this catalog.
  assert.ok(
    catalog.some(({ descriptor }) => descriptor.id === 'application.describe'),
  );
});

test('Bash completions handle command groups and leaf flags', () => {
  const completion = run('completion', 'bash');
  assert.match(completion, /^complete -F _sempiternal_complete sempiternal$/m);
  const script = [
    completion,
    'COMP_WORDS=(sempiternal history co)',
    'COMP_CWORD=2',
    '_sempiternal_complete',
    'printf "%s\\n" "${COMPREPLY[@]}"',
    'COMP_WORDS=(sempiternal --profile local workflow start --request)',
    'COMP_CWORD=5',
    '_sempiternal_complete',
    'printf "%s\\n" "${COMPREPLY[@]}"',
  ].join('\n');
  assert.deepEqual(
    execFileSync('bash', ['-s'], { input: script, encoding: 'utf8' })
      .trim()
      .split('\n'),
    ['compare', 'corpus', '--request-file', '--request-id'],
  );
  assert.match(
    run('completion', 'zsh'),
    /compdef _sempiternal_complete sempiternal/,
  );
  assert.match(run('completion', 'fish'), /case 'history corpus'\n/);
  assert.match(run('completion', 'fish'), /^complete -c sempiternal /m);
});

test('the MCP tool says which operations need a running worker', () => {
  assert.match(
    operatorToolDescription(workflowOperations.query.descriptor),
    /worker/i,
  );
  assert.doesNotMatch(
    operatorToolDescription(workflowOperations.signal.descriptor),
    /worker/i,
  );
});

test('CLI MCP configuration preserves the sempiternal mcp launch path', () => {
  const configuration = z
    .object({ command: z.string(), args: z.array(z.string()) })
    .parse(
      JSON.parse(run('mcp', 'configuration', '--namespace', 'operations')),
    );
  assert.equal(configuration.command, 'sempiternal');
  assert.equal(configuration.args[0], 'mcp');
  assert.ok(configuration.args.includes('operations'));
});

test('standalone UI help documents its OIDC configuration path', () => {
  assert.match(run('ui', 'start', '--help'), /--oidc-config VALUE/);
});

test('embedded MCP requires a distinct Temporal credential for a JWT frontend', () => {
  const directory = mkdtempSync(join(tmpdir(), 'temporal-credential-test-'));
  try {
    const token = join(directory, 'mcp-token');
    writeFileSync(token, 'a'.repeat(64), { mode: 0o600 });
    const arguments_ = [
      executable,
      'server',
      'start',
      '--jwks-file',
      'placeholder',
      '--mcp-port',
      '0',
      '--mcp-token-file',
      token,
    ];
    const invoke = (...extra: string[]) =>
      spawnSync(process.execPath, [...arguments_, ...extra], {
        cwd: directory,
        encoding: 'utf8',
      });
    const missing = invoke();
    assert.equal(missing.status, 1);
    assert.match(
      missing.stderr,
      /requires a separate --mcp-temporal-token-file/,
    );
    const duplicate = invoke('--mcp-temporal-token-file', token);
    assert.equal(duplicate.status, 1);
    assert.match(duplicate.stderr, /separate from the MCP bearer token/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

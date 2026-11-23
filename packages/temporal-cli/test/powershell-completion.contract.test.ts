import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runOfflineDiscovery } from '../src/operator-discovery.js';

test('PowerShell completion is generated from the offline command catalog', async () => {
  const chunks: string[] = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(
      typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(),
    );
    return true;
  }) as typeof process.stdout.write;
  try {
    assert.equal(await runOfflineDiscovery(['completion', 'powershell']), true);
  } finally {
    process.stdout.write = originalWrite;
  }
  const output = chunks.join('');
  assert.match(
    output,
    /^Register-ArgumentCompleter -Native -CommandName sempiternal /m,
  );
  assert.match(output, /'workflow start'/);
  assert.match(output, /'--workflow-id'/);
  assert.match(output, /CompletionResult/);
});

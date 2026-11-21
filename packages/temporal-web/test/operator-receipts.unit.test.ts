import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runWithStartReceipt } from '../src/operator-receipts.js';

test('a writable-by-other-users receipt boundary cannot witness or dispatch a start', async () => {
  if (process.platform === 'win32') return;
  const directory = await mkdtemp(join(tmpdir(), 'temporal-unsafe-receipt-'));
  try {
    await chmod(directory, 0o777);
    const result = await runWithStartReceipt({
      directory,
      endpoint: 'grpc://127.0.0.1:7233',
      context: 'local',
      namespace: 'default',
      authenticated: false,
      input: {
        namespace: 'default',
        workflowId: 'workflow',
        workflowType: 'example',
        taskQueue: 'queue',
        requestId: 'request',
        arguments: { encoding: 'application', values: [] },
      },
      async invoke() {
        assert.fail('the start must be blocked before visiting Temporal');
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INTERNAL');
    assert.equal(result.error.outcome, 'not-dispatched');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

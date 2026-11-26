import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  installStoredReceipts,
  runWithStartReceipt,
} from '../src/operator-receipts.js';
import { createOperationExecutor } from '../src/server/execute.js';
import { storedReceiptOperations } from '../src/operation-recovery.js';

const endpoint = 'grpc://127.0.0.1:7233';
const principal = 'operator';
const scope = { connectionId: 'local', authorizationKey: 'test' };
const request = { scope, principal, authorize: () => 'allowed' as const };

async function persistStart(
  directory: string,
  namespace: string,
  index: number,
  accepted: boolean,
) {
  const workflowId = `${namespace}-workflow-${index}`;
  const result = await runWithStartReceipt({
    directory,
    endpoint,
    context: 'local',
    namespace,
    authenticated: true,
    input: {
      namespace,
      workflowId,
      workflowType: 'example',
      taskQueue: 'queue',
      requestId: `${namespace}-request-${index}`,
      arguments: { encoding: 'application', values: [] },
    },
    async invoke() {
      // A start that Temporal never answered leaves only the request file, which is the
      // "Unconfirmed" receipt the listing reports beside the accepted ones.
      if (!accepted)
        return {
          version: 1 as const,
          ok: false as const,
          error: {
            operationId: 'workflow.start',
            code: 'UNKNOWN_OUTCOME' as const,
            message: 'The response was lost.',
            outcome: 'unknown' as const,
            retry: 'reconcile-first' as const,
          },
        };
      return {
        version: 1 as const,
        ok: true as const,
        data: {
          outcome: 'accepted' as const,
          observation: {},
          disposition: 'started' as const,
          execution: {
            kind: 'workflow-execution' as const,
            connectionId: 'local',
            namespace,
            workflowId,
            runId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
          },
        },
      };
    },
  });
  return result;
}

// The listing reads the receipt files a bounded number at a time. These pin what that must not
// change: the answer is the namespace's own receipts in operation-ID order, a limit cuts it at the
// same place, and following the cursor visits every receipt once.
test('a listing over a long history returns one namespace in operation-ID order, and its cursor visits every receipt once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-listing-'));
  try {
    for (let index = 0; index < 45; index += 1)
      await persistStart(directory, 'default', index, index % 3 !== 0);
    for (let index = 0; index < 30; index += 1)
      await persistStart(directory, 'other', index, true);
    const executor = createOperationExecutor(
      installStoredReceipts({ directory, endpoint, principal }),
    );
    const seen: string[] = [];
    let after: string | undefined;
    let pages = 0;
    for (; pages < 20; pages += 1) {
      const answer = await executor.execute(
        'receipt.list',
        { namespace: 'default', limit: 10, ...(after ? { after } : {}) },
        scope,
        request,
      );
      assert.equal(answer.ok, true);
      if (!answer.ok) return;
      const page = storedReceiptOperations.list.output.parse(answer.data);
      assert.ok(page.receipts.length <= 10);
      seen.push(...page.receipts.map((receipt) => receipt.operationId));
      assert.ok(
        page.receipts.every((receipt) => receipt.namespace === 'default'),
        'no receipt of another namespace',
      );
      if (page.cursor === undefined) break;
      after = page.cursor;
    }
    assert.equal(seen.length, 45);
    assert.equal(new Set(seen).size, 45, 'no receipt twice');
    assert.deepEqual(seen, [...seen].sort(), 'in operation-ID order');
    assert.equal(pages, 4, 'forty-five receipts at ten a page is five pages');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

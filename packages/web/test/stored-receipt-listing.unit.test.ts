import assert from 'node:assert/strict';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  digest,
  installStoredReceipts,
  namespaceDirectory,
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

async function list(directory: string, namespace: string) {
  const executor = createOperationExecutor(
    installStoredReceipts({ directory, endpoint, principal }),
  );
  return executor.execute('receipt.list', { namespace }, scope, request);
}

// A start is a request file and an acceptance file, so a namespace of about a thousand starts is two
// thousand files. A listing counts the requests only, and reads only its own namespace's directory,
// so a quiet namespace lists beside a busy one and the busy one lists past two thousand files.
test('a listing reads only its own namespace and counts a start once, so a directory above two thousand files still lists', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-listing-large-'));
  try {
    for (let index = 0; index < 3; index += 1) {
      await persistStart(directory, 'busy', index, true);
      await persistStart(directory, 'quiet', index, true);
    }
    // The acceptance files of earlier starts, which a listing never reads and never counts.
    const busy = namespaceDirectory(directory, 'busy');
    for (let index = 0; index < 2100; index += 1)
      await writeFile(
        join(busy, `${index.toString(16).padStart(64, '0')}.accepted.json`),
        '',
        { mode: 0o600 },
      );
    assert.ok((await readdir(busy)).length > 2000);
    for (const namespace of ['quiet', 'busy']) {
      const answer = await list(directory, namespace);
      assert.equal(answer.ok, true, namespace);
      if (!answer.ok) return;
      const page = storedReceiptOperations.list.output.parse(answer.data);
      assert.equal(page.receipts.length, 3, namespace);
      assert.ok(
        page.receipts.every((receipt) => receipt.namespace === namespace),
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/** Writes one valid stored start request straight into a namespace's directory. */
async function writeReceipt(
  own: string,
  namespace: string,
  index: number,
  receiptEndpoint = endpoint,
) {
  const requestId = `${namespace}-request-${index}`;
  const operationId = digest('workflow.start', endpoint, namespace, requestId);
  await writeFile(
    join(own, `${operationId}.json`),
    JSON.stringify({
      receipt: { operationId, requestId },
      target: {
        context: 'local',
        namespace,
        workflowId: `${namespace}-workflow-${index}`,
      },
      endpoint: receiptEndpoint,
      fingerprint: digest(requestId),
    }),
    { mode: 0o600 },
  );
  return operationId;
}

async function page(
  directory: string,
  namespace: string,
  limit: number,
  after?: string,
) {
  const executor = createOperationExecutor(
    installStoredReceipts({ directory, endpoint, principal }),
  );
  const answer = await executor.execute(
    'receipt.list',
    { namespace, limit, ...(after ? { after } : {}) },
    scope,
    request,
  );
  if (!answer.ok) throw new Error(answer.error.message);
  return storedReceiptOperations.list.output.parse(answer.data);
}

test('a namespace with more than two thousand receipts lists its first page and the next, and every receipt once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-listing-limit-'));
  try {
    const own = namespaceDirectory(directory, 'crowded');
    await mkdir(own, { recursive: true, mode: 0o700 });
    const ids: string[] = [];
    for (let index = 0; index < 2100; index += 1)
      ids.push(await writeReceipt(own, 'crowded', index));
    ids.sort();
    const first = await page(directory, 'crowded', 100);
    assert.deepEqual(
      first.receipts.map((receipt) => receipt.operationId),
      ids.slice(0, 100),
      'the first page is the smallest hundred IDs',
    );
    assert.equal(first.cursor, ids[99]);
    const second = await page(directory, 'crowded', 100, first.cursor);
    assert.deepEqual(
      second.receipts.map((receipt) => receipt.operationId),
      ids.slice(100, 200),
      'the next page starts after the cursor',
    );
    // The cursor walks the whole history, with nothing refused and nothing twice.
    const seen: string[] = [];
    let after: string | undefined;
    for (let pages = 0; pages < 30; pages += 1) {
      const next = await page(directory, 'crowded', 100, after);
      seen.push(...next.receipts.map((receipt) => receipt.operationId));
      if (next.cursor === undefined) break;
      after = next.cursor;
    }
    assert.deepEqual(seen, ids);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a page fills even when most of the receipts nearest the cursor belong to another endpoint', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-listing-skip-'));
  try {
    const own = namespaceDirectory(directory, 'mixed');
    await mkdir(own, { recursive: true, mode: 0o700 });
    const mine: string[] = [];
    // Two thirds are another endpoint's, so one window of IDs holds fewer than a page of this one's.
    for (let index = 0; index < 1500; index += 1) {
      const foreign = index % 3 !== 0;
      const id = await writeReceipt(
        own,
        'mixed',
        index,
        foreign ? 'grpc://elsewhere:7233' : endpoint,
      );
      if (!foreign) mine.push(id);
    }
    mine.sort();
    const seen: string[] = [];
    let after: string | undefined;
    for (let pages = 0; pages < 40; pages += 1) {
      const next = await page(directory, 'mixed', 100, after);
      if (next.cursor !== undefined)
        assert.equal(next.receipts.length, 100, 'a page with a cursor is full');
      seen.push(...next.receipts.map((receipt) => receipt.operationId));
      if (next.cursor === undefined) break;
      after = next.cursor;
    }
    assert.deepEqual(seen, mine);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('receipts written before the per-namespace layout are moved into it and still list and read', async () => {
  const written = await mkdtemp(join(tmpdir(), 'temporal-listing-new-'));
  const legacy = await mkdtemp(join(tmpdir(), 'temporal-listing-legacy-'));
  try {
    await persistStart(written, 'default', 1, true);
    await persistStart(written, 'default', 2, false);
    await persistStart(written, 'other', 1, true);
    for (const namespace of ['default', 'other'])
      for (const name of await readdir(namespaceDirectory(written, namespace)))
        await copyFile(
          join(namespaceDirectory(written, namespace), name),
          join(legacy, name),
        );
    const answer = await list(legacy, 'default');
    assert.equal(answer.ok, true);
    if (!answer.ok) return;
    const receipts = storedReceiptOperations.list.output.parse(
      answer.data,
    ).receipts;
    assert.deepEqual(
      receipts.map((receipt) => receipt.acceptance.state).sort(),
      ['accepted', 'unconfirmed'],
    );
    const flat = (await readdir(legacy)).filter((name) =>
      name.endsWith('.json'),
    );
    assert.deepEqual(flat, [], 'every receipt left the flat directory');
    assert.equal(
      (await readdir(namespaceDirectory(legacy, 'other'))).length,
      2,
      'the other namespace kept its request and acceptance',
    );
  } finally {
    await rm(written, { recursive: true, force: true });
    await rm(legacy, { recursive: true, force: true });
  }
});

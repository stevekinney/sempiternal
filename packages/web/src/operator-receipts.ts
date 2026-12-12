import { defaultOperatorDirectory } from './operator-configuration.js';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  opendir,
  rename,
  unlink,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { protocolVersion, startReceiptSchema } from './protocol.js';
import { TemporalOperationError } from './protocol.js';
import type { OperationEnvelope } from './protocol.js';
import { storedReceiptOperations } from './operation-recovery.js';
import type { StoredStartReceipt } from './operation-recovery.js';
import { installOperation } from './server/execute.js';
import type { CallContext } from './server/execute.js';
import { workflowOperations } from './workflow.js';

export { startReceiptSchema };
export type OperatorEnvelope = OperationEnvelope<unknown>;
type Target = {
  context: string;
  namespace: string;
  workflowId: string;
  runId?: string;
};

function canonicalJSON(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(canonicalJSON).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) =>
        Buffer.compare(Buffer.from(left), Buffer.from(right)),
      );
    return (
      '{' +
      entries
        .map(([key, entry]) => canonicalJSON(key) + ':' + canonicalJSON(entry))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export function digest(...values: unknown[]) {
  return createHash('sha256').update(canonicalJSON(values)).digest('hex');
}

export function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

const isPrivate = (stat: { mode: number; uid: number }) =>
  process.platform === 'win32' ||
  ((stat.mode & 0o077) === 0 && stat.uid === process.getuid?.());

export async function checkDirectory(path: string) {
  const directory = await lstat(path).catch((error: unknown) => {
    if (!hasCode(error, 'ENOENT')) throw error;
  });
  if (!directory) return false;
  if (!directory.isDirectory() || !isPrivate(directory))
    throw new Error(
      'Receipt storage must be a private directory owned by the operator user',
    );
  return true;
}

export async function readReceipt(path: string): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !isPrivate(stat) || stat.size > 128 * 1024)
      throw new Error('Invalid receipt file');
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}

export async function persist(directory: string, path: string, value: unknown) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await checkDirectory(directory)))
    throw new Error('Receipt directory disappeared before write');
  const staging = join(directory, `.receipt-${randomUUID()}`);
  const file = await open(staging, 'wx', 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(value) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    await link(staging, path);
    if (process.platform !== 'win32') {
      const parent = await open(directory, 'r');
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
    }
  } finally {
    await unlink(staging);
  }
}

export function defaultReceiptDirectory() {
  return join(defaultOperatorDirectory(), 'receipts');
}

type StartReceiptStore = {
  directory: string;
  endpoint: string;
  principal: string;
};
const storedRequest = z.strictObject({
  receipt: startReceiptSchema,
  target: z.strictObject({
    context: z.string(),
    namespace: z.string(),
    workflowId: z.string(),
  }),
  endpoint: z.string(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});

/** How many receipt files a listing reads at once. */
const listReadConcurrency = 16;

/**
 * How many receipt IDs a listing keeps in memory at once. A directory of any size is streamed
 * name by name and only this many of the smallest IDs after the cursor are held, so a namespace
 * with a long history lists page by page and never refuses.
 */
const listWindow = 256;

/**
 * Stream a directory's names and return the smallest `count` receipt IDs above `after`, in order.
 * Only a start's own file counts: its acceptance beside it is the same receipt. Memory is bounded
 * by `count`, whatever the directory holds.
 */
async function smallestReceiptIds(
  path: string,
  after: string | undefined,
  count: number,
  signal: AbortSignal,
): Promise<string[]> {
  const directory = await opendir(path).catch((error: unknown) => {
    if (hasCode(error, 'ENOENT')) return undefined;
    throw error;
  });
  if (!directory) return [];
  const kept: string[] = [];
  for await (const entry of directory) {
    signal.throwIfAborted();
    if (!entry.isFile() || !/^[0-9a-f]{64}\.json$/.test(entry.name)) continue;
    const operationId = entry.name.slice(0, -5);
    if (after !== undefined && operationId <= after) continue;
    if (kept.length === count && operationId > (kept.at(-1) as string))
      continue;
    // Insert in order; the largest falls off once the window is full.
    let low = 0;
    let high = kept.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((kept[middle] as string) < operationId) low = middle + 1;
      else high = middle;
    }
    kept.splice(low, 0, operationId);
    if (kept.length > count) kept.pop();
  }
  return kept;
}

/**
 * Start receipts live in one directory per namespace, named by the namespace's digest, so a
 * listing reads only its own namespace's files and never the whole store's history. The digest
 * keeps any namespace name a safe single path segment.
 */
export function namespaceDirectory(directory: string, namespace: string) {
  return join(directory, 'by-namespace', digest('namespace', namespace));
}

/** Create a namespace's receipt directory and check that every level of it is private. */
async function privateNamespaceDirectory(directory: string, namespace: string) {
  const leaf = namespaceDirectory(directory, namespace);
  await mkdir(leaf, { recursive: true, mode: 0o700 });
  for (const path of [directory, dirname(leaf), leaf])
    if (!(await checkDirectory(path)))
      throw new Error('Receipt directory disappeared before write');
  return leaf;
}

const adopting = new Map<string, Promise<void>>();

/**
 * Receipts written before the per-namespace layout sit beside each other in the store's own
 * directory. Each is moved, once per process, into its namespace's directory (an acceptance first,
 * so a request is never left without one that exists), and an unreadable file stays where it is.
 */
export function adoptFlatReceipts(directory: string): Promise<void> {
  const known = adopting.get(directory);
  if (known) return known;
  const adoption = (async () => {
    if (!(await checkDirectory(directory))) return;
    const names = new Set<string>();
    for await (const entry of await opendir(directory))
      if (
        entry.isFile() &&
        /^[0-9a-f]{64}(\.accepted)?\.json$/.test(entry.name)
      )
        names.add(entry.name);
    for (const name of names) {
      if (name.endsWith('.accepted.json')) continue;
      const record = await readReceipt(join(directory, name)).then(
        (raw) => storedRequest.safeParse(raw),
        () => undefined,
      );
      if (!record?.success) continue;
      const target = await privateNamespaceDirectory(
        directory,
        record.data.target.namespace,
      );
      const accepted = name.replace(/\.json$/, '.accepted.json');
      for (const moved of names.has(accepted) ? [accepted, name] : [name])
        await rename(join(directory, moved), join(target, moved)).catch(
          (error: unknown) => {
            if (!hasCode(error, 'ENOENT')) throw error;
          },
        );
    }
  })();
  adopting.set(directory, adoption);
  // A failure is not remembered: the next call tries again.
  adoption.catch(() => adopting.delete(directory));
  return adoption;
}

/** Install scoped metadata reads for Workflow starts already persisted by this host. */
export function installStoredReceipts(store: StartReceiptStore) {
  const { get, list } = storedReceiptOperations;
  function requireOwner(context: CallContext, operationId: string) {
    if (store.principal !== context.request.principal)
      throw new TemporalOperationError({
        code: 'FORBIDDEN',
        operationId,
        message: 'This receipt store belongs to another principal.',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
  }
  async function summarize(
    operationId: string,
    namespace: string,
    context: CallContext,
  ): Promise<StoredStartReceipt | undefined> {
    context.signal.throwIfAborted();
    const receiptDirectory = namespaceDirectory(store.directory, namespace);
    const raw = await readReceipt(
      join(receiptDirectory, `${operationId}.json`),
    ).catch((error: unknown) => {
      if (!hasCode(error, 'ENOENT')) throw error;
    });
    if (raw === undefined) return;
    const record = storedRequest.parse(raw);
    const { target, receipt } = record;
    if (
      record.endpoint !== store.endpoint ||
      target.namespace !== namespace ||
      target.context !== context.request.scope.connectionId
    )
      return;
    if (
      receipt.operationId !== operationId ||
      operationId !==
        digest('workflow.start', store.endpoint, namespace, receipt.requestId)
    )
      throw new Error('Receipt identity does not match its stored request');
    const accepted = await readReceipt(
      join(receiptDirectory, `${operationId}.accepted.json`),
    ).catch((error: unknown) => {
      if (!hasCode(error, 'ENOENT')) throw error;
    });
    const observed =
      accepted === undefined
        ? undefined
        : z
            .object({
              receipt: startReceiptSchema,
              data: workflowOperations.start.output,
            })
            .parse(accepted);
    const exactRun = observed?.data.execution;
    if (
      observed &&
      (observed.receipt.operationId !== operationId ||
        observed.receipt.requestId !== receipt.requestId ||
        exactRun?.runId !== observed.receipt.runId ||
        exactRun?.namespace !== namespace ||
        exactRun.connectionId !== target.context ||
        exactRun.workflowId !== target.workflowId)
    )
      throw new Error(
        'Stored acceptance does not match the exact Workflow Run',
      );
    return {
      operationId,
      requestId: receipt.requestId,
      namespace,
      workflowId: target.workflowId,
      acceptance: exactRun
        ? {
            state: 'accepted',
            runId: exactRun.runId,
            evidence: 'local-receipt',
          }
        : { state: 'unconfirmed' },
    };
  }
  return [
    installOperation(get, async ({ namespace, operationId }, context) => {
      requireOwner(context, get.descriptor.id);
      await adoptFlatReceipts(store.directory);
      const receipt = (await checkDirectory(store.directory))
        ? await summarize(operationId, namespace, context)
        : undefined;
      if (receipt) return receipt;
      throw new TemporalOperationError({
        code: 'NOT_FOUND',
        operationId: get.descriptor.id,
        message: 'No receipt matches that ID in this scope.',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
    }),
    installOperation(list, async ({ namespace, after, limit }, context) => {
      requireOwner(context, list.descriptor.id);
      await adoptFlatReceipts(store.directory);
      if (!(await checkDirectory(store.directory))) return { receipts: [] };
      const own = namespaceDirectory(store.directory, namespace);
      if (!(await checkDirectory(own))) return { receipts: [] };
      const receipts: StoredStartReceipt[] = [];
      // The names are streamed a window at a time, in sorted order after the cursor. A receipt that
      // belongs to another endpoint or connection is skipped, so a window may not fill a page: the
      // next window starts after the last ID of this one, until the page is full or the directory
      // is exhausted. A page load grows with this namespace's history, never the whole store's.
      let cursor = after;
      for (;;) {
        const names = await smallestReceiptIds(
          own,
          cursor,
          Math.max(listWindow, limit + 1),
          context.signal,
        );
        for (
          let start = 0;
          start < names.length;
          start += listReadConcurrency
        ) {
          const summaries = await Promise.all(
            names
              .slice(start, start + listReadConcurrency)
              .map((operationId) => summarize(operationId, namespace, context)),
          );
          for (const receipt of summaries) {
            if (!receipt) continue;
            if (receipts.length === limit)
              return { receipts, cursor: receipts.at(-1)?.operationId };
            receipts.push(receipt);
          }
        }
        if (names.length < Math.max(listWindow, limit + 1)) break;
        cursor = names.at(-1);
      }
      return { receipts };
    }),
  ];
}

/** Persist the request identity before the RPC and bind any accepted replay to its exact Run. */
export async function runWithStartReceipt(options: {
  input: unknown;
  context: string;
  namespace: string;
  endpoint: string;
  directory: string;
  authenticated: boolean;
  signal?: AbortSignal;
  invoke(): Promise<OperationEnvelope<unknown>>;
}): Promise<OperatorEnvelope> {
  const parsed = workflowOperations.start.input.safeParse(options.input);
  if (!parsed.success || parsed.data.namespace !== options.namespace)
    return options.invoke();
  const { workflowId, requestId } = parsed.data;
  const target: Target = {
    context: options.context,
    namespace: options.namespace,
    workflowId,
  };
  const operationId = digest(
    'workflow.start',
    options.endpoint,
    target.namespace,
    requestId,
  );
  const receipt = { operationId, requestId };
  const record = {
    receipt,
    target,
    endpoint: options.endpoint,
    fingerprint: digest(options.input),
  };
  const receiptDirectory = namespaceDirectory(
    options.directory,
    target.namespace,
  );
  const requestPath = join(receiptDirectory, operationId + '.json');
  const acceptedPath = join(receiptDirectory, operationId + '.accepted.json');
  function fail(
    code: 'CONFLICT' | 'INTERNAL' | 'CANCELED' | 'UNKNOWN_OUTCOME',
    message: string,
    outcome: 'not-dispatched' | 'unknown',
    retry: 'safe-to-retry' | 'do-not-retry' | 'reconcile-first',
  ): OperatorEnvelope {
    return {
      version: protocolVersion,
      ok: false,
      receipt,
      error: {
        operationId: 'workflow.start',
        code,
        message,
        outcome,
        retry,
        correlation: { requestId },
      },
    };
  }
  try {
    await adoptFlatReceipts(options.directory);
    await privateNamespaceDirectory(options.directory, target.namespace);
    await persist(receiptDirectory, requestPath, record);
  } catch (error) {
    if (!hasCode(error, 'EEXIST'))
      return fail(
        'INTERNAL',
        'The pre-dispatch receipt could not be persisted.',
        'not-dispatched',
        'safe-to-retry',
      );
    try {
      if (digest(await readReceipt(requestPath)) !== digest(record))
        return fail(
          'CONFLICT',
          'The request ID is already bound to different start inputs.',
          'not-dispatched',
          'do-not-retry',
        );
    } catch {
      return fail(
        'INTERNAL',
        'The pre-dispatch receipt could not be read.',
        'not-dispatched',
        'reconcile-first',
      );
    }
  }
  async function readAcceptance() {
    const data = z
      .object({
        receipt: startReceiptSchema,
        data: z.record(z.string(), z.unknown()),
      })
      .parse(await readReceipt(acceptedPath));
    const result = workflowOperations.start.output.parse({
      observation: {},
      ...data.data,
    });
    if (
      data.receipt.operationId !== operationId ||
      data.receipt.requestId !== requestId ||
      result.execution.workflowId !== workflowId ||
      result.execution.namespace !== options.namespace ||
      result.execution.connectionId !== options.context ||
      result.execution.runId !== data.receipt.runId
    )
      throw new Error('The accepted receipt is invalid.');
    return { result, receipt: data.receipt };
  }
  if (!options.authenticated) {
    try {
      const accepted = await readAcceptance();
      return {
        version: protocolVersion,
        ok: true,
        data: accepted.result,
        receipt: accepted.receipt,
      };
    } catch (error) {
      if (!hasCode(error, 'ENOENT'))
        return fail(
          'INTERNAL',
          'The accepted receipt could not be read.',
          'unknown',
          'reconcile-first',
        );
    }
  }
  if (options.signal?.aborted)
    return fail(
      'CANCELED',
      'The request ended before dispatch.',
      'not-dispatched',
      'safe-to-retry',
    );
  const result = await options.invoke();
  if (!result.ok) return { ...result, receipt };
  const data = workflowOperations.start.output.parse(result.data);
  const accepted = { ...receipt, runId: data.execution.runId };
  try {
    try {
      await persist(receiptDirectory, acceptedPath, {
        receipt: accepted,
        data,
      });
    } catch (error) {
      if (
        !hasCode(error, 'EEXIST') ||
        (await readAcceptance()).receipt.runId !== accepted.runId
      )
        throw error;
    }
  } catch {
    const failure = fail(
      'UNKNOWN_OUTCOME',
      'Temporal accepted the start, but its receipt could not be updated.',
      'unknown',
      'reconcile-first',
    );
    return { ...failure, receipt: accepted };
  }
  return { ...result, receipt: accepted };
}

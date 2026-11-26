import { defaultOperatorDirectory } from './operator-configuration.js';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, opendir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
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
type StartReceipt = z.infer<typeof startReceiptSchema>;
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
    const raw = await readReceipt(
      join(store.directory, `${operationId}.json`),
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
      join(store.directory, `${operationId}.accepted.json`),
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
      if (!(await checkDirectory(store.directory))) return { receipts: [] };
      const directory = await opendir(store.directory).catch(
        (error: unknown) => {
          if (hasCode(error, 'ENOENT')) return undefined;
          throw error;
        },
      );
      if (!directory) return { receipts: [] };
      const ids: string[] = [];
      let scanned = 0;
      for await (const entry of directory) {
        context.signal.throwIfAborted();
        if (++scanned > 2000)
          throw new TemporalOperationError({
            code: 'CONFLICT',
            operationId: list.descriptor.id,
            message:
              'The receipt directory exceeds the bounded listing limit. Read a receipt by its exact ID.',
            outcome: 'not-dispatched',
            retry: 'do-not-retry',
          });
        if (entry.isFile() && /^[0-9a-f]{64}\.json$/.test(entry.name)) {
          const operationId = entry.name.slice(0, -5);
          if (after === undefined || operationId > after) ids.push(operationId);
        }
      }
      const receipts: StoredStartReceipt[] = [];
      const ordered = ids.sort();
      // Every receipt in the directory is read, whichever namespace it belongs to, so a store with
      // a long history is a long list of small files. Reading them one after another made a page
      // load grow with that history (and with the number of namespaces listed in turn); a bounded
      // number are read together instead, and the answer is taken in the same sorted order, so the
      // page, the cursor and the limit mean what they always did.
      for (
        let start = 0;
        start < ordered.length;
        start += listReadConcurrency
      ) {
        const summaries = await Promise.all(
          ordered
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
  const requestPath = join(options.directory, operationId + '.json');
  const acceptedPath = join(options.directory, operationId + '.accepted.json');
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
    await persist(options.directory, requestPath, record);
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
      await persist(options.directory, acceptedPath, {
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

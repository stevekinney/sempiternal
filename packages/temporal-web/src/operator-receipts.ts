import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { protocolVersion } from './protocol.js';
import type { OperationEnvelope } from './protocol.js';
import { workflowOperations } from './workflow.js';

export const startReceiptSchema = z.strictObject({
  operationId: z.string(),
  requestId: z.string(),
  runId: z.string().optional(),
});
type StartReceipt = z.infer<typeof startReceiptSchema>;
export type OperatorEnvelope = OperationEnvelope<unknown> & {
  receipt?: StartReceipt;
};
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

function digest(...values: unknown[]) {
  return createHash('sha256').update(canonicalJSON(values)).digest('hex');
}

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function persist(directory: string, path: string, value: unknown) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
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
  const configuration =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : process.platform === 'win32'
        ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
        : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configuration, 'temporal-toolkit', 'receipts');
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
      if (
        digest(JSON.parse(await readFile(requestPath, 'utf8'))) !==
        digest(record)
      )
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
      .parse(JSON.parse(await readFile(acceptedPath, 'utf8')));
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

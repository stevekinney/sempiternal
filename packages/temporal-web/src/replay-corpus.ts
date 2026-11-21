import { z } from 'zod';
import { defineOperation } from './operation.js';
import { errorCodeSchema } from './protocol.js';
import {
  identifierSchema,
  namespaceSchema,
  referenceKey,
  runIdSchema,
  workflowExecutionSchema,
} from './references.js';
import { encodedHistorySchema } from './replay.js';

const maximumRuns = 20;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const run = z.strictObject({
  workflowId: identifierSchema,
  runId: runIdSchema,
});
const source = z.enum(['history', 'allow-archive']);
const entry = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('captured'),
    history: encodedHistorySchema,
  }),
  z.strictObject({
    state: z.literal('unavailable'),
    execution: workflowExecutionSchema,
    code: errorCodeSchema,
    reason: z.enum(['export', 'size-limit']),
  }),
]);
const corpusBody = z.strictObject({
  version: z.literal(1),
  mode: z.literal('replay-corpus'),
  selection: z.strictObject({
    kind: z.literal('exact'),
    source,
    connectionId: identifierSchema,
    namespace: namespaceSchema,
  }),
  capturedAt: z.number().int().nonnegative(),
  entries: z.array(entry).min(1).max(maximumRuns),
});

/** The portable manifest and ordered, exact-run encoded Histories. */
export const replayCorpusSchema = corpusBody.extend({ sha256: digest });

/** A persistable corpus with a checksum covering selection, order, and History data. */
export type ReplayCorpus = z.output<typeof replayCorpusSchema>;

/** Freeze a list of exact runs with the existing encoded History export permissions. */
export const historyCorpusCaptureOperation = defineOperation({
  id: 'history.corpus.capture',
  family: 'history',
  behavior: 'read',
  input: z.strictObject({
    namespace: namespaceSchema,
    runs: z
      .array(run)
      .min(1)
      .max(maximumRuns)
      .refine(
        (runs) =>
          new Set(
            runs.map(({ workflowId, runId }) =>
              JSON.stringify([workflowId, runId]),
            ),
          ).size === runs.length,
        'Each Workflow ID and Run ID pair must be unique.',
      ),
    source: source.default('history'),
  }),
  output: replayCorpusSchema,
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    connectionId,
    namespace,
  }),
});

async function checksum(body: z.output<typeof corpusBody>) {
  // Canonicalize object keys while preserving array order and JSON values.
  const canonical = JSON.stringify(body, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : value,
  );
  const hash = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export async function sealReplayCorpus(
  body: z.input<typeof corpusBody>,
): Promise<ReplayCorpus> {
  const parsed = corpusBody.parse(body);
  return { ...parsed, sha256: await checksum(parsed) };
}

/** Check corpus identity, uniqueness, and integrity before using a stored artifact. */
export async function verifyReplayCorpus(
  value: unknown,
): Promise<ReplayCorpus> {
  const corpus = replayCorpusSchema.parse(value);
  const { sha256, ...body } = corpus;
  const seen = new Set<string>();
  for (const entry of body.entries) {
    const execution =
      entry.state === 'captured' ? entry.history.execution : entry.execution;
    const key = referenceKey(execution);
    if (
      execution.connectionId !== body.selection.connectionId ||
      execution.namespace !== body.selection.namespace ||
      seen.has(key)
    )
      throw new Error(
        'Replay corpus contains a duplicate run or a run outside its selection.',
      );
    seen.add(key);
  }
  if (sha256 !== (await checksum(body)))
    throw new Error('Replay corpus checksum does not match its contents.');
  return corpus;
}

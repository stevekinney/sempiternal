import {
  artifactOperations,
  TemporalOperationError,
  type OperationTransport,
} from 'sempiternal-web';
import { expect, test } from 'vitest';
import {
  listRunArtifacts,
  readArtifactChunk,
  type RunReference,
} from '../../src/lib/run-artifacts/run-artifacts.js';

const run: RunReference = {
  namespace: 'default',
  workflowId: 'order-1',
  runId: '3f0c2f49-2d6a-4a3c-9a52-6f2f3b6f6f10',
};
const descriptor = (artifactId: string, runId = run.runId) => ({
  namespace: run.namespace,
  artifactId,
  kind: 'incident' as const,
  sizeBytes: 150_000,
  sha256: 'a'.repeat(64),
  workflowId: run.workflowId,
  runId,
  connectionId: 'local',
  mediaType: 'application/json' as const,
  encoding: 'utf-8' as const,
  createdAt: 1_000,
  expiresAt: 2_000,
  resourceUri: `temporal-artifact:/default/${artifactId}/0`,
});
const first = 'b1d0a2b4-8d3f-4b8e-8f43-0a8b0f4c1a11';
const other = 'c2e1b3c5-9e40-4c9f-9054-1b9c1a5d2b22';

function recorder(
  answer: (operationId: string, input: unknown) => unknown,
  calls: { operationId: string; input: unknown }[] = [],
) {
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(operation: { descriptor: { id: string } }, input: unknown) {
      calls.push({ operationId: operation.descriptor.id, input });
      return answer(operation.descriptor.id, input);
    },
  } as unknown as OperationTransport;
  return { transport, calls };
}
const refusal = (code: 'FORBIDDEN' | 'UNSUPPORTED') =>
  new TemporalOperationError({
    operationId: 'artifact.list',
    code,
    message: 'refused',
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });

test('AC1: the run view lists a preview of descriptor fields only, with no contents and no read', async () => {
  const { transport, calls } = recorder(() => ({
    artifacts: [descriptor(first), descriptor(other, 'different-run')],
  }));
  const listing = await listRunArtifacts(transport, run);
  expect(listing).toEqual({
    state: 'listed',
    previews: [
      {
        artifactId: first,
        kind: 'incident',
        sizeBytes: 150_000,
        sha256: 'a'.repeat(64),
        createdAt: 1_000,
        expiresAt: 2_000,
        finalized: true,
      },
    ],
  });
  expect(calls.map(({ operationId }) => operationId)).toEqual([
    artifactOperations.list.descriptor.id,
  ]);
  expect(calls[0]?.input).toEqual(run);
});

test('AC2: artifact.read is not called until the reference is opened, then reads bounded chunks', async () => {
  const { transport, calls } = recorder((operationId, input) => {
    if (operationId === 'artifact.list')
      return { artifacts: [descriptor(first)] };
    const { offset } = input as { offset: number };
    return {
      artifact: descriptor(first),
      offset,
      data: btoa(offset === 0 ? 'hello ' : 'world'),
      nextOffset: offset === 0 ? 6 : undefined,
    };
  });
  await listRunArtifacts(transport, run);
  expect(calls.some(({ operationId }) => operationId === 'artifact.read')).toBe(
    false,
  );
  const one = await readArtifactChunk(transport, run, first, 0);
  expect(one).toMatchObject({ state: 'read', nextOffset: 6 });
  const two = await readArtifactChunk(transport, run, first, 6);
  expect(two).toMatchObject({ state: 'read', nextOffset: undefined });
  const reads = calls.filter(
    ({ operationId }) => operationId === 'artifact.read',
  );
  expect(reads.map(({ input }) => input)).toEqual([
    { namespace: run.namespace, artifactId: first, offset: 0 },
    { namespace: run.namespace, artifactId: first, offset: 6 },
  ]);
  if (one.state === 'read')
    expect(new TextDecoder().decode(one.bytes)).toBe('hello ');
});

test('AC3: a refused list or read shows no contents and states why', async () => {
  const forbidden = recorder(() => {
    throw refusal('FORBIDDEN');
  });
  expect(await readArtifactChunk(forbidden.transport, run, first, 0)).toEqual({
    state: 'withheld',
    cause: 'forbidden',
    reason: 'You are not permitted to read this artifact.',
  });
  const unconfigured = recorder(() => {
    throw refusal('UNSUPPORTED');
  });
  expect(await listRunArtifacts(unconfigured.transport, run)).toEqual({
    state: 'withheld',
    cause: 'not-configured',
    reason: 'No artifact store is configured for this connection.',
  });
});

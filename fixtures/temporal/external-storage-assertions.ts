import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@temporalio/client';
import { ExternalStorage, StorageDriverClaim } from '@temporalio/common';
import type { StorageDriver } from '@temporalio/common';
import { ProtobufJsonPayloadConverter } from '@temporalio/common/protobufs';
import proto from '@temporalio/proto';
import type { temporal } from '@temporalio/proto';
import {
  payloadSchema,
  referenceKey,
  TemporalOperationError,
  wireRecordSchema,
  workflowOperations,
} from 'temporal-integration';
import type { WorkflowExecution } from 'temporal-integration';
import {
  interpretPayload,
  payloadOperations,
} from 'temporal-integration/codecs';
import { createHttpTransport } from 'temporal-integration/http';
import {
  createHttpHandler,
  createOperationExecutor,
  createPayloadOperations,
  createWorkflowOperations,
  normalizeMessage,
} from 'temporal-integration/server';
import { z } from 'zod';
import { operationErrorMatches, until } from './environment.ts';
import type { probeWorkflow } from './workflows.ts';

const { Payload } = proto.temporal.api.common.v1;
const storageReferenceConverter = new ProtobufJsonPayloadConverter(proto);
const recordedInput = z.object({
  workflowExecutionStartedEventAttributes: z.object({
    input: z.object({ payloads: z.tuple([payloadSchema]) }),
  }),
});

export async function verifyExternalStorage(
  client: Client,
  namespace: string,
  prefix: string,
) {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-toolkit-storage-'));
  const driverName = 'fixture-files';
  const objectIds: string[] = [];
  let reads = 0;
  async function readObject(
    claim: Record<string, string>,
    signal?: AbortSignal,
  ) {
    const objectId = z.uuid().parse(claim.objectId);
    reads++;
    return Payload.decode(
      await readFile(join(directory, objectId), { signal }),
    );
  }
  const driver: StorageDriver = {
    name: driverName,
    type: 'fixture.file-storage',
    store: ({ abortSignal, limiter }, payloads) =>
      Promise.all(
        payloads.map((payload) =>
          limiter.permit(payload, async () => {
            const objectId = randomUUID();
            await writeFile(
              join(directory, objectId),
              Payload.encode(payload).finish(),
              { signal: abortSignal },
            );
            objectIds.push(objectId);
            return new StorageDriverClaim({ objectId });
          }),
        ),
      ),
    retrieve: ({ abortSignal, limiter }, claims) =>
      Promise.all(
        claims.map((claim) =>
          limiter.permit(claim, () => readObject(claim.claimData, abortSignal)),
        ),
      ),
  };
  try {
    const storage = new ExternalStorage({
      drivers: [driver],
      payloadSizeThreshold: 256,
      concurrency: { maxDriverOperations: 1, maxOperationsPerMessage: 1 },
    });
    const writer = new Client({
      connection: client.connection,
      namespace,
      dataConverter: { externalStorage: storage },
    });
    const value = 'External Storage fixture payload. '.repeat(70);
    const workflowId = `${prefix}-external-payload`;
    const handle = await writer.workflow.start<typeof probeWorkflow>(
      'probeWorkflow',
      {
        workflowId,
        taskQueue: `${prefix}-external-storage-offline`,
        args: [value],
        workflowExecutionTimeout: '60s',
      },
    );
    assert.equal(objectIds.length, 1);
    const connectionId = 'fixture';
    const execution: WorkflowExecution = {
      kind: 'workflow-execution',
      connectionId,
      namespace,
      workflowId,
      runId: handle.firstExecutionRunId,
    };
    const fieldPath = [
      'workflowExecutionStartedEventAttributes',
      'input',
      'payloads',
      0,
    ];
    const location = { resource: execution, fieldPath };
    const origin = 'http://localhost';
    async function history(signal: AbortSignal) {
      return client.connection.withAbortSignal(signal, async () => {
        const result = await client.workflowService.getWorkflowExecutionHistory(
          { namespace, execution },
        );
        const started =
          result.history?.events?.[0]?.workflowExecutionStartedEventAttributes;
        const payload = started?.input?.payloads?.[0];
        return (
          payload &&
          payloadSchema.parse(
            normalizeMessage(Payload, Payload.create(payload)),
          )
        );
      });
    }
    function transport(mayDownload: boolean) {
      const scope = { connectionId, authorizationKey: randomUUID() };
      const executor = createOperationExecutor([
        ...createWorkflowOperations(client, {
          identity: 'fixture-storage-viewer',
        }),
        ...createPayloadOperations({
          resolve: async (requested, { signal }) =>
            referenceKey(requested.resource) === referenceKey(execution) &&
            JSON.stringify(requested.fieldPath) === JSON.stringify(fieldPath)
              ? history(signal)
              : undefined,
          decoder: () => ({
            provenance: {
              configurationId: driverName,
              context: { ...scope, namespace },
              mode: 'server-converter',
            },
            decode: async (payloads) => payloads,
            async download(payload, signal) {
              const reference =
                storageReferenceConverter.fromPayload<temporal.api.sdk.v1.IExternalStorageReference>(
                  Payload.fromObject(payload),
                );
              assert.equal(reference.driverName, driverName);
              assert.ok(reference.claimData);
              try {
                const data = await readObject(reference.claimData, signal);
                return payloadSchema.parse(normalizeMessage(Payload, data));
              } catch (error) {
                if (
                  !(error instanceof Error) ||
                  !('code' in error) ||
                  error.code !== 'ENOENT'
                )
                  throw error;
                throw new TemporalOperationError({
                  code: 'NOT_FOUND',
                  operationId: 'payload.download',
                  message: 'The stored object is unavailable.',
                  retry: 'do-not-retry',
                  outcome: 'not-dispatched',
                });
              }
            },
          }),
        }),
      ]);
      const handler = createHttpHandler({
        origin,
        executor,
        authenticate: () => ({
          principal: 'fixture-storage-viewer',
          scope,
          authorize: ({ resource, operation }) =>
            'namespace' in resource &&
            resource.namespace === namespace &&
            (operation.id !== 'payload.download' || mayDownload)
              ? 'allowed'
              : 'forbidden',
        }),
      });
      return createHttpTransport({
        endpoint: `${origin}/temporal`,
        context: scope,
        headers: () => ({ origin }),
        fetch: (input, parameters) => handler(new Request(input, parameters)),
      });
    }
    const operator = transport(true);
    const observer = transport(false);
    await until(
      'external payload Workflow appearing in Visibility',
      (signal) =>
        operator.execute(
          workflowOperations.search,
          { criteria: { namespace, query: `WorkflowId = "${workflowId}"` } },
          { signal },
        ),
      (result) =>
        result.entries.some(
          (entry) => entry.execution.runId === execution.runId,
        ),
    );
    const page = await operator.execute(workflowOperations.history, {
      execution,
    });
    const entry = page.entries[0];
    assert.equal(entry?.eventId, '1');
    const [original] = recordedInput.parse(
      wireRecordSchema.parse(entry?.observation),
    ).workflowExecutionStartedEventAttributes.input.payloads;
    assert.equal(original.externalPayloads?.length, 1);
    assert.ok(original.data);
    assert.deepEqual(interpretPayload(original), { state: 'unknown' });
    const decode = await observer.execute(payloadOperations.decode, location);
    assert.deepEqual(decode.original.payload, original);
    assert.deepEqual(decode.decoded, original);
    await assert.rejects(
      observer.execute(payloadOperations.download, location),
      operationErrorMatches('FORBIDDEN', 'not-dispatched'),
    );
    assert.equal(reads, 0);

    const downloaded = await operator.execute(
      payloadOperations.download,
      location,
    );
    assert.deepEqual(downloaded.original, { ...location, payload: original });
    assert.deepEqual(interpretPayload(downloaded.decoded), {
      state: 'interpreted',
      encoding: 'json/plain',
      value,
    });
    assert.equal(reads, 1);
    const [ownedObject] = objectIds;
    assert.ok(ownedObject);
    await rm(join(directory, ownedObject));
    await assert.rejects(
      operator.execute(payloadOperations.download, location),
      operationErrorMatches('NOT_FOUND', 'not-dispatched'),
    );
    const afterRemoval = await operator.execute(
      payloadOperations.decode,
      location,
    );
    assert.deepEqual(afterRemoval.decoded, original);
    assert.equal(reads, 2);
    await handle.terminate('Owned external storage fixture complete');
    return {
      execution,
      storedObjects: objectIds.length,
      wireReferencePreserved: true,
      providerReads: reads,
      deniedBeforeRead: true,
      missingObjectReported: true,
    };
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

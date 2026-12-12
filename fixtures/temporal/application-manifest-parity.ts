import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createTemporalOperator,
  diagnoseTemporalConnection,
} from 'sempiternal-web/server';
import { applicationManifestFixture } from './application-manifest-fixture.ts';
import {
  capacityFixture,
  parityExtension,
} from './application-manifest-fixture.ts';
import {
  inspectWriteReceiptOperation,
  reconcileReceiptOperation,
} from 'sempiternal-web';
import type { createSvelteParity } from './svelte-operator-parity.ts';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import {
  applicationManifestOperation,
  workflowOperations,
  bytesToBase64,
} from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import { createHttpTransport } from 'sempiternal-web/http';
import { verifySvelteApplicationManifest } from '../svelte/application-manifest-ssr.ts';

type Invoke = (
  operation: string,
  input: Record<string, unknown>,
) => Promise<unknown>;

export async function verifyApplicationManifestParity(
  {
    namespace,
    taskQueue,
    prefix,
    client,
  }: {
    namespace: string;
    taskQueue: string;
    prefix: string;
    client: Client;
  },
  {
    cli,
    tool,
    web,
    executor,
    request,
    svelte,
  }: {
    cli: Invoke;
    tool: Invoke;
    web: Invoke;
    executor: OperationExecutor;
    request: RequestContext;
    svelte: Awaited<ReturnType<typeof createSvelteParity>>;
  },
) {
  const direct: Invoke = (operation, input) =>
    executor.execute(operation, input, request.scope, request);
  const read = (result: unknown) =>
    z.object({ ok: z.literal(true), data: z.unknown() }).parse(result).data;
  const rejection = (result: unknown) =>
    z
      .object({
        ok: z.literal(false),
        error: z.object({ code: z.string(), outcome: z.string() }),
      })
      .parse(result).error;
  const application = (values: unknown[]) => ({
    encoding: 'application',
    values,
  });
  const discovery = applicationManifestOperation.descriptor.id;
  const manifest = applicationManifestOperation.output.parse(
    read(await web(discovery, { namespace })),
  );
  assert.equal(manifest.provenance, 'project-declared');
  assert.equal(manifest.revision, 'approval-fixture-v1');
  const [declaration] = manifest.workflows;
  assert.equal(declaration?.workflowType, 'approvalWorkflow');
  assert.ok(declaration && !Object.hasOwn(declaration, 'description'));
  assert.deepEqual(declaration?.taskQueues, [taskQueue]);
  assert.deepEqual(
    declaration?.messages.map(({ name, kind }) => [kind, name]),
    [
      ['query', 'decision'],
      ['update', 'decide'],
      ['signal', 'allowDecision'],
      ['signal', 'withdrawDecision'],
    ],
  );
  assert.ok(declaration?.resultSchema);

  const start = {
    namespace,
    taskQueue,
    workflowType: 'approvalWorkflow',
    workflowId: `${prefix}-manifest`,
    requestId: randomUUID(),
    arguments: application(['invalid expiry']),
  };
  const invalid = { code: 'INVALID_INPUT', outcome: 'not-dispatched' };
  for (const invoke of [cli, tool, web, direct]) {
    assert.deepEqual(read(await invoke(discovery, { namespace })), manifest);
    assert.deepEqual(rejection(await invoke('workflow.start', start)), invalid);
    assert.deepEqual(
      rejection(
        await invoke('workflow.start', {
          ...start,
          requestId: randomUUID(),
          taskQueue: taskQueue + '-undeclared',
          arguments: application([Date.now() + 300_000]),
        }),
      ),
      invalid,
    );
  }
  assert.deepEqual(
    rejection(
      await web('workflow.signal-with-start', {
        ...start,
        requestId: randomUUID(),
        arguments: application([Date.now() + 300_000]),
        signalName: 'allowDecision',
        signalArguments: application(['extra']),
      }),
    ),
    invalid,
  );
  assert.deepEqual(
    rejection(
      await web('workflow.update-with-start', {
        ...start,
        requestId: randomUUID(),
        arguments: application([Date.now() + 300_000]),
        update: {
          name: 'decide',
          updateId: randomUUID(),
          arguments: application([{ version: 0, decision: 'approved' }]),
        },
      }),
    ),
    invalid,
  );
  const { execution } = workflowOperations.start.output.parse(
    read(
      await cli('workflow.start', {
        ...start,
        requestId: randomUUID(),
        arguments: application([Date.now() + 300_000]),
      }),
    ),
  );
  const query = { execution, name: 'decision', arguments: application([]) };
  const before = workflowOperations.query.output.parse(
    read(await web('workflow.query', query)),
  );
  for (const invoke of [cli, tool, web, direct]) {
    assert.deepEqual(read(await invoke('workflow.query', query)), before);
    assert.deepEqual(
      rejection(
        await invoke('workflow.query', {
          ...query,
          arguments: application(['extra']),
        }),
      ),
      invalid,
    );
    const wire = {
      encoding: 'wire',
      payloads: [
        {
          metadata: {
            encoding: bytesToBase64(new TextEncoder().encode('json/plain')),
          },
          data: bytesToBase64(new TextEncoder().encode('"extra"')),
        },
      ],
    };
    assert.deepEqual(
      read(await invoke('workflow.query', { ...query, arguments: wire })),
      before,
    );
    assert.deepEqual(
      rejection(
        await invoke('workflow.update', {
          execution,
          name: 'decide',
          updateId: randomUUID(),
          arguments: application([{ version: 0, decision: 'approved' }]),
        }),
      ),
      invalid,
    );
    assert.deepEqual(
      rejection(
        await invoke('workflow.signal', {
          execution,
          name: 'allowDecision',
          requestId: randomUUID(),
          arguments: application(['extra']),
        }),
      ),
      invalid,
    );
  }
  const plain = createTemporalOperator(client, {
    identity: 'without-manifest',
  });
  assert.equal(plain.executor.descriptor(discovery), undefined);
  assert.deepEqual(
    read(
      await plain.executor.execute(
        'workflow.query',
        {
          ...query,
          arguments: application(['extra']),
        },
        request.scope,
        request,
      ),
    ),
    before,
  );

  const transport = createHttpTransport({
    endpoint: 'http://fixture/temporal',
    context: request.scope,
    fetch: async (_, init) => {
      const { operation, input } = z
        .object({
          operation: z.string(),
          input: z.record(z.string(), z.unknown()),
        })
        .parse(JSON.parse(String(init?.body)));
      const envelope = z
        .object({ ok: z.boolean() })
        .passthrough()
        .parse(await web(operation, input));
      return Response.json(envelope, { status: envelope.ok ? 200 : 400 });
    },
  });
  assert.deepEqual(
    await verifySvelteApplicationManifest(transport, execution),
    {
      manifest,
      decision: before,
      rejection: invalid,
    },
  );
  const notAllowed = await executor.execute(
    'workflow.query',
    query,
    request.scope,
    {
      ...request,
      authorize: ({ operation }) =>
        operation.id === 'workflow.describe' ? 'forbidden' : 'allowed',
    },
  );
  assert.deepEqual(rejection(notAllowed), {
    code: 'FORBIDDEN',
    outcome: 'not-dispatched',
  });
  const updateId = randomUUID();
  const updateInput = {
    execution,
    name: 'decide',
    updateId,
    waitFor: 'accepted',
    arguments: application([{ version: 1, decision: 'approved' }]),
  };
  const update = workflowOperations.update.output.parse(
    read(await tool('workflow.update', updateInput)),
  );
  assert.equal(update.stage, 'accepted');
  read(
    await web('workflow.signal', {
      execution,
      name: 'allowDecision',
      requestId: randomUUID(),
      arguments: application([]),
    }),
  );
  assert.equal(
    await client.workflow
      .getHandle(execution.workflowId, execution.runId)
      .result(),
    'approved',
  );
  const recovery = {
    receipt: { operation: 'workflow.update' as const, execution, updateId },
  };
  const localEvidence = await svelte.read(
    inspectWriteReceiptOperation,
    recovery,
  );
  assert.equal(localEvidence.state, 'accepted');
  for (const invoke of [direct, web, cli, tool]) {
    assert.deepEqual(
      inspectWriteReceiptOperation.output.parse(
        read(
          await invoke(inspectWriteReceiptOperation.descriptor.id, recovery),
        ),
      ),
      localEvidence,
    );
    assert.deepEqual(rejection(await invoke('workflow.update', updateInput)), {
      code: 'UNKNOWN_OUTCOME',
      outcome: 'unknown',
    });
  }
  for (const recovered of [
    await svelte.read(reconcileReceiptOperation, recovery),
    ...(await Promise.all(
      [direct, web, cli, tool].map(async (invoke) =>
        reconcileReceiptOperation.output.parse(
          read(await invoke(reconcileReceiptOperation.descriptor.id, recovery)),
        ),
      ),
    )),
  ]) {
    assert.equal(recovered.state, 'observed-update');
    assert.equal(recovered.update.updateId, updateId);
    assert.equal(recovered.update.stage, 'completed');
  }
}

export async function applicationParitySetup(
  client: Client,
  address: string,
  namespace: string,
  taskQueue: string,
  directory: string,
) {
  const replayMetadata = {
    workflowBundle: 'operator-parity',
    dataConverter: 'temporal-sdk-default',
    sdkVersion: 'fixture',
  };
  const viewsDirectory = join(directory, 'views');
  const capacityDirectory = join(directory, 'capacity');
  await mkdir(capacityDirectory);
  const { executor } = createTemporalOperator(client, {
    identity: 'parity-web',
    doctor: (namespace, context) =>
      diagnoseTemporalConnection({
        address,
        namespace,
        tls: false,
        timeoutMs: Math.max(1, context.deadline - Date.now()),
        signal: context.signal,
      }),
    applicationManifest: applicationManifestFixture(namespace, taskQueue),
    extensions: [parityExtension(namespace)],
    ...capacityFixture(namespace, taskQueue, capacityDirectory),
    viewsDirectory,
    receiptStore: {
      directory: join(directory, 'operator-receipts'),
      endpoint: `grpc://${address}`,
      principal: 'parity-web',
    },
    historyExportMetadata: () => replayMetadata,
  });
  const metadataModule = join(directory, 'replay-metadata.mjs');
  await writeFile(
    metadataModule,
    `import { applicationManifestFixture, capacityFixture, parityExtension } from ${JSON.stringify(import.meta.resolve('./application-manifest-fixture.ts'))};
export default () => ({ identity: 'parity-web', historyExportMetadata: () => (${JSON.stringify(replayMetadata)}), applicationManifest: applicationManifestFixture(${JSON.stringify(namespace)}, ${JSON.stringify(taskQueue)}), extensions: [parityExtension(${JSON.stringify(namespace)})], ...capacityFixture(${JSON.stringify(namespace)}, ${JSON.stringify(taskQueue)}, ${JSON.stringify(capacityDirectory)}) });`,
  );
  const moduleArgs = ['--module', metadataModule];

  return { executor, moduleArgs, viewsDirectory, capacityDirectory };
}

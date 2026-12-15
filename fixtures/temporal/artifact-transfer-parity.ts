import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Client } from '@temporalio/client';
import {
  artifactOperations,
  historyCorpusCaptureOperation,
  incidentCaptureOperation,
  verifyReplayCorpus,
} from 'sempiternal-web';
import type { Operation, WorkflowExecution } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  createHttpHandler,
  createTemporalOperator,
} from 'sempiternal-web/server';
import type { RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import { operatorEntry } from '../../tooling/temporal-server.ts';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };

const exec = promisify(execFile);
const success = z.object({ ok: z.literal(true), data: z.unknown() });
const failure = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string() }),
});

export async function verifyArtifactTransferParity(
  client: Client,
  address: string,
  namespace: string,
  probe: Pick<WorkflowExecution, 'workflowId' | 'runId'>,
  scratch: string,
) {
  const directory = join(scratch, 'artifact-transfer');
  const request: RequestContext = {
    principal: 'temporal-operator',
    scope: { connectionId: 'local', authorizationKey: randomUUID() },
    authorize: ({ resource }) =>
      'namespace' in resource && resource.namespace !== namespace
        ? 'forbidden'
        : 'allowed',
  };
  const { executor } = createTemporalOperator(client, {
    identity: request.principal,
    artifactStore: { directory, partition: JSON.stringify([address, false]) },
    historyExportMetadata: () => ({
      workflowBundle: 'artifact-transfer-fixture',
      sdkVersion: toolchain.temporalSdk,
      dataConverter: 'default',
    }),
  });
  const origin = 'http://localhost';
  const handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => request,
  });
  const transport = createHttpTransport({
    context: request.scope,
    endpoint: origin + '/temporal',
    headers: () => ({ origin }),
    fetch: (input, init) => handler(new Request(input, init)),
  });
  const invoke = async <Input extends z.ZodType, Output extends z.ZodType>(
    operation: Operation<Input, Output>,
    input: z.input<Input>,
    context = request,
  ) => executor.execute(operation.descriptor.id, input, context.scope, context);
  const arguments_ = [
    '--address',
    address,
    '--namespace',
    namespace,
    '--artifacts-directory',
    directory,
  ];
  const cli = async (id: string, input: unknown) => {
    const result = await exec(process.execPath, [
      operatorEntry,
      id,
      ...arguments_,
      '--input',
      JSON.stringify(input),
    ]);
    return success.parse(JSON.parse(result.stdout)).data;
  };
  const mcp = new McpClient({ name: 'artifact-transfer-parity', version: '1' });
  const tool = async (id: string, input: Record<string, unknown>) =>
    CallToolResultSchema.parse(
      await mcp.callTool({
        name: `temporal_${id.replaceAll(/[.-]/g, '_')}`,
        arguments: input,
      }),
    );
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [operatorEntry, 'mcp', ...arguments_],
    }),
  );
  const operations = artifactOperations;
  try {
    const execution = {
      ...probe,
      namespace,
      connectionId: request.scope.connectionId,
      kind: 'workflow-execution' as const,
    };
    const incident = incidentCaptureOperation.output.parse(
      success.parse(
        await invoke(incidentCaptureOperation, {
          execution,
          includeReplayHistory: true,
        }),
      ).data,
    );
    assert.equal(incident.replayHistory?.state, 'captured');
    const corpus = await verifyReplayCorpus(
      success.parse(
        await invoke(historyCorpusCaptureOperation, {
          namespace,
          runs: [probe],
        }),
      ).data,
    );
    assert.equal(corpus.entries[0]?.state, 'captured');
    const begin = (kind: 'incident' | 'replay-corpus', bytes: Buffer) =>
      operations.begin.input.parse({
        namespace,
        kind,
        sizeBytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        // The incident names the run it captured, so a run view can list it without reading it.
        ...(kind === 'incident'
          ? { workflowId: probe.workflowId, runId: probe.runId }
          : {}),
      });
    const bytes = Buffer.from(JSON.stringify(incident));
    const upload = operations.begin.output.parse(
      await cli(operations.begin.descriptor.id, begin('incident', bytes)),
    );
    const target = { namespace, artifactId: upload.artifactId };
    assert.deepEqual(await transport.execute(operations.list, { namespace }), {
      artifacts: [],
    });
    assert.equal(
      failure.parse(await invoke(operations.read, target)).error.code,
      'CONFLICT',
    );
    assert.equal(
      failure.parse(await invoke(operations.finalize, target)).error.code,
      'CONFLICT',
    );
    assert.equal(
      failure.parse(
        await invoke(operations.compareIncidents, {
          namespace,
          leftArtifactId: target.artifactId,
          rightArtifactId: target.artifactId,
        }),
      ).error.code,
      'CONFLICT',
    );

    for (let offset = 0; offset < bytes.length; offset += 256) {
      const data = bytes.subarray(offset, offset + 256).toString('base64');
      const call = { ...target, offset, data };
      const response =
        offset === 0
          ? success.parse(
              (await tool(operations.append.descriptor.id, call))
                .structuredContent,
            ).data
          : success.parse(await invoke(operations.append, call)).data;
      assert.equal(
        operations.append.output.parse(response).receivedBytes,
        Math.min(bytes.length, offset + 256),
      );
      if (offset === 0) {
        assert.deepEqual(
          await transport.execute(operations.append, call),
          response,
        );
        const changed = {
          ...call,
          data: Buffer.from('changed').toString('base64'),
        };
        assert.equal(
          failure.parse(await invoke(operations.append, changed)).error.code,
          'CONFLICT',
        );
      }
    }

    const finalize = await tool(operations.finalize.descriptor.id, target);
    const descriptor = operations.finalize.output.parse(
      success.parse(finalize.structuredContent).data,
    );
    assert.ok(
      finalize.content.some(
        (content) =>
          content.type === 'resource_link' &&
          content.uri === descriptor.resourceUri,
      ),
    );
    assert.deepEqual(
      success.parse(await invoke(operations.finalize, target)).data,
      descriptor,
    );
    assert.deepEqual(await transport.execute(operations.list, { namespace }), {
      artifacts: [descriptor],
    });
    // The run's own listing finds the incident by its descriptor, and carries no contents.
    assert.equal(descriptor.workflowId, probe.workflowId);
    assert.equal(descriptor.runId, probe.runId);
    assert.deepEqual(
      await transport.execute(operations.list, {
        namespace,
        workflowId: probe.workflowId,
        runId: probe.runId,
      }),
      { artifacts: [descriptor] },
    );
    assert.deepEqual(
      await transport.execute(operations.list, {
        namespace,
        workflowId: probe.workflowId,
        runId: randomUUID(),
      }),
      { artifacts: [] },
    );
    assert.equal(
      (await mcp.listResources()).resources[0]?.uri,
      descriptor.resourceUri,
    );
    const resource = (await mcp.readResource({ uri: descriptor.resourceUri }))
      .contents[0];
    assert.equal(
      z.object({ blob: z.string() }).parse(resource).blob,
      bytes.toString('base64'),
    );

    const downloaded: Buffer[] = [];
    let offset: number | undefined = 0;
    do {
      const part: z.output<typeof operations.read.output> =
        await transport.execute(operations.read, {
          ...target,
          offset,
          limit: 128,
        });
      downloaded.push(Buffer.from(part.data, 'base64'));
      offset = part.nextOffset;
    } while (offset !== undefined);
    assert.deepEqual(Buffer.concat(downloaded), bytes);
    assert.equal(
      (
        await transport.execute(operations.compareIncidents, {
          namespace,
          leftArtifactId: target.artifactId,
          rightArtifactId: target.artifactId,
        })
      ).status,
      'match',
    );

    const corpusBytes = Buffer.from(JSON.stringify(corpus));
    const corpusUpload = await transport.execute(
      operations.begin,
      begin('replay-corpus', corpusBytes),
    );
    const corpusTarget = { namespace, artifactId: corpusUpload.artifactId };
    for (let position = 0; position < corpusBytes.length; position += 4096)
      await transport.execute(operations.append, {
        ...corpusTarget,
        offset: position,
        data: corpusBytes
          .subarray(position, position + 4096)
          .toString('base64'),
      });
    await transport.execute(operations.finalize, corpusTarget);
    const returned = operations.read.output.parse(
      await cli(operations.read.descriptor.id, corpusTarget),
    );
    assert.equal(
      (
        await verifyReplayCorpus(
          JSON.parse(Buffer.from(returned.data, 'base64').toString()),
        )
      ).sha256,
      corpus.sha256,
    );

    assert.equal(
      failure.parse(
        await invoke(operations.read, target, {
          ...request,
          principal: 'other',
        }),
      ).error.code,
      'NOT_FOUND',
    );
    const denied = await invoke(
      operations.compareIncidents,
      {
        namespace,
        leftArtifactId: target.artifactId,
        rightArtifactId: target.artifactId,
      },
      {
        ...request,
        authorize: ({ operation }) =>
          operation.id === operations.read.descriptor.id
            ? 'forbidden'
            : 'allowed',
      },
    );
    assert.equal(failure.parse(denied).error.code, 'FORBIDDEN');
    assert.deepEqual(await transport.execute(operations.discard, target), {
      discarded: true,
    });
    await assert.rejects(
      mcp.readResource({ uri: descriptor.resourceUri }),
      /Artifact was not found/,
    );
    assert.deepEqual(await transport.execute(operations.discard, target), {
      discarded: false,
    });
  } finally {
    await mcp.close();
  }
}

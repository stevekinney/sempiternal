import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunContext } from '@openai/agents';
import { createToolbox } from 'armorer';
import { createMcpHttpHandler } from 'sempiternal-mcp';
import {
  hostOperations,
  operationJsonSchema,
  protocolVersion,
} from 'sempiternal-web';
import {
  createOperationExecutor,
  installOperation,
  resolveOperatorConnection,
  withConfiguredTemporalOperator,
} from 'sempiternal-web/server';
import { createTemporalTools } from '../src/index.js';
import { toTemporalOpenAIAgentTools } from '../src/openai-agents.js';

test('Armorer and MCP expose the same installed operation catalog', async (context) => {
  const artifactsDirectory = await mkdtemp(join(tmpdir(), 'temporal-toolset-'));
  context.after(() => rm(artifactsDirectory, { recursive: true, force: true }));
  const settings = await resolveOperatorConnection({
    address: '127.0.0.1:7233',
    namespace: 'default',
    context: 'test',
  });
  await withConfiguredTemporalOperator(
    settings,
    { artifactsDirectory },
    async (operator) => {
      const tools = createTemporalTools(operator);
      const mcp = createMcpHttpHandler({
        operator: {
          operations: operator.operations,
          executor: createOperationExecutor([]),
        },
        namespace: operator.namespace,
        authenticate: () => ({
          scope: operator.scope,
          principal: 'test',
          authorize: () => 'allowed',
        }),
      });
      const response = await mcp(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
          }),
        }),
      );
      assert.equal(response.status, 200);
      const { result } = await response.json();
      assert.ok(tools.length > 100);
      assert.ok(tools.some(({ name }) => name === 'temporal_artifact_read'));
      assert.deepEqual(
        tools.map(({ name }) => name),
        result.tools.map(({ name }: { name: string }) => name),
      );
      for (const [index, tool] of tools.entries()) {
        const discovered = result.tools[index];
        assert.equal(tool.description, discovered.description, tool.name);
        assert.equal(
          tool.metadata?.readOnly,
          discovered.annotations.readOnlyHint,
          tool.name,
        );
        assert.equal(
          tool.metadata?.dangerous,
          discovered.annotations.destructiveHint,
          tool.name,
        );
        assert.deepEqual(
          tool.toJSON().input,
          discovered.inputSchema,
          tool.name,
        );
      }
      const sdkTools = await toTemporalOpenAIAgentTools(createToolbox(tools));
      assert.deepEqual(
        sdkTools.map(({ name }) => name),
        tools.map(({ name }) => name),
      );
      for (const [index, sdkTool] of sdkTools.entries()) {
        assert.equal(sdkTool.strict, false);
        assert.deepEqual(
          sdkTool.parameters,
          tools[index]?.toJSON().input,
          sdkTool.name,
        );
      }
    },
  );
});

test('a selected command uses the host executor and preserves authorization envelopes', async () => {
  let calls = 0;
  const operation = installOperation(hostOperations.serverStart, async () => {
    calls++;
    return { state: 'running' as const, endpoint: '127.0.0.1:7233' };
  });
  const operations = [operation];
  const executor = createOperationExecutor(operations);
  const scope = { connectionId: 'test', authorizationKey: 'test' };
  let allowed = false;
  const operator = {
    operations,
    execute: (id: string, input: unknown, signal?: AbortSignal) =>
      executor.execute(
        id,
        input,
        scope,
        {
          scope,
          principal: 'agent',
          authorize: () => (allowed ? 'allowed' : 'forbidden'),
        },
        { signal },
      ),
  };
  const tools = createTemporalTools(operator, [operation.descriptor.id]);
  assert.throws(
    () => createTemporalTools(operator, ['workflow.describe']),
    /Unknown Temporal operation IDs: workflow.describe/,
  );
  assert.deepEqual(createTemporalTools(operator, []), []);
  const [tool] = tools;
  assert.ok(tool);
  assert.deepEqual(tool.toJSON().input, {
    ...operationJsonSchema(operation.input, 'input'),
    type: 'object',
  });
  const invalid = await tool.executeWith({ params: {} });
  assert.equal(invalid.outcome, 'error');
  assert.equal(tool.metadata?.mutates, true);
  const sdkTools = await toTemporalOpenAIAgentTools(createToolbox(tools));
  const [command] = sdkTools;
  assert.ok(command?.type === 'function');
  const invoke = () =>
    command.invoke(new RunContext(), JSON.stringify({ preset: 'development' }));
  const denied = await invoke();
  assert.partialDeepStrictEqual(denied, {
    version: protocolVersion,
    ok: false,
    error: { code: 'FORBIDDEN', outcome: 'not-dispatched' },
  });
  assert.equal(calls, 0);
  allowed = true;
  assert.partialDeepStrictEqual(await invoke(), {
    version: protocolVersion,
    ok: true,
    data: { state: 'running', endpoint: '127.0.0.1:7233' },
  });
  assert.equal(calls, 1);
});

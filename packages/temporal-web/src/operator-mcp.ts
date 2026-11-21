import { operationJsonSchema } from './discovery.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { createTemporalOperator } from './server/operator.js';
import type { OperationDescriptor } from './operation.js';
import type { OperationEnvelope } from './protocol.js';
import { failureSchema, successSchema } from './protocol.js';

import { startReceiptSchema } from './operator-receipts.js';

type Operations = ReturnType<typeof createTemporalOperator>['operations'];

/** The MCP tool description for an operation, including when it needs a running worker. */
export function operatorToolDescription(descriptor: OperationDescriptor) {
  const base = `Temporal ${descriptor.id} (${descriptor.behavior}). Uses the configured server and scope.`;
  return descriptor.requiresWorker
    ? `${base} A worker polling the Workflow's task queue must answer it; with none polling it waits out its deadline and the error reports how many workers were seen polling.`
    : base;
}

export async function serveOperator(
  operations: Operations,
  execute: (
    operation: string,
    input: unknown,
    signal: AbortSignal,
  ) => Promise<OperationEnvelope<unknown>>,
) {
  const tools = new Map(
    operations.map(({ descriptor, input, output }) => {
      const name = `temporal_${descriptor.id.replaceAll(/[.-]/g, '_')}`;
      const inputSchema = operationJsonSchema(input, 'input');
      const success = successSchema.extend({ data: output });
      const outputSchema = operationJsonSchema(
        descriptor.id === 'workflow.start'
          ? z.union([
              success.extend({ receipt: startReceiptSchema.optional() }),
              failureSchema.extend({ receipt: startReceiptSchema.optional() }),
            ])
          : z.union([success, failureSchema]),
        'output',
      );
      return [
        name,
        {
          descriptor,
          tool: {
            name,
            description: operatorToolDescription(descriptor),
            inputSchema: { ...inputSchema, type: 'object' as const },
            outputSchema: { ...outputSchema, type: 'object' as const },
            annotations: {
              readOnlyHint: descriptor.behavior !== 'command',
              destructiveHint: descriptor.behavior === 'command',
              openWorldHint: true,
            },
          },
        },
      ] as const;
    }),
  );
  if (tools.size !== operations.length)
    throw new Error('Duplicate Temporal MCP tool name');
  const server = new Server(
    { name: 'temporal-operator', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: Array.from(tools.values(), ({ tool }) => tool),
  }));
  server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params }, { signal }) => {
      const operation = tools.get(params.name);
      if (!operation)
        return {
          isError: true,
          content: [{ type: 'text', text: 'Unknown Temporal operation.' }],
        };
      const result = await execute(
        operation.descriptor.id,
        params.arguments ?? {},
        signal,
      );
      return {
        isError: !result.ok,
        structuredContent: result,
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve;
  });
  const stop = () => void server.close();
  process.stdin.once('end', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await server.connect(transport);
    await closed;
  } finally {
    process.stdin.off('end', stop);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await server.close();
  }
}

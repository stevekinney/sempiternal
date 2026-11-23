import { artifactOperations } from 'temporal-web';
import {
  artifactResourceLink,
  installArtifactResources,
} from './operator-artifact-resources.js';
import { operationJsonSchema } from 'temporal-web';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { createTemporalOperator } from 'temporal-web/server';
import { operatorToolDescription, operatorToolName } from './tool-metadata.js';
import type { OperationEnvelope } from 'temporal-web';
import { failureSchema, successSchema } from 'temporal-web';

import { startReceiptSchema } from 'temporal-web/server';

type Operations = ReturnType<typeof createTemporalOperator>['operations'];

export function createOperatorMcpServer(
  operations: Operations,
  execute: (
    operation: string,
    input: unknown,
    signal: AbortSignal,
  ) => Promise<OperationEnvelope<unknown>>,
  namespace: string,
) {
  const tools = new Map(
    operations.map(
      (operation) =>
        [operatorToolName(operation.descriptor.id), operation] as const,
    ),
  );
  const schemas = new Map<string, ReturnType<typeof describeTool>>();
  function describeTool(
    name: string,
    { descriptor, input, output }: Operations[number],
  ) {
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
    return {
      name,
      description: operatorToolDescription(descriptor),
      inputSchema: { ...inputSchema, type: 'object' as const },
      outputSchema: { ...outputSchema, type: 'object' as const },
      annotations: {
        readOnlyHint: descriptor.behavior !== 'command',
        destructiveHint: descriptor.behavior === 'command',
        openWorldHint: true,
      },
    };
  }
  function toolSchema(name: string, operation: Operations[number]) {
    const cached = schemas.get(name);
    if (cached) return cached;
    const tool = describeTool(name, operation);
    schemas.set(name, tool);
    return tool;
  }
  if (tools.size !== operations.length)
    throw new Error('Duplicate Temporal MCP tool name');
  const exposesArtifacts = operations.some(
    ({ descriptor }) => descriptor.id === artifactOperations.read.descriptor.id,
  );
  const server = new Server(
    { name: 'temporal-operator', version: '0.1.0' },
    {
      capabilities: {
        tools: {},
        ...(exposesArtifacts ? { resources: {} } : {}),
      },
    },
  );
  if (exposesArtifacts) installArtifactResources(server, execute, namespace);
  server.setRequestHandler(ListToolsRequestSchema, async ({ params }) => {
    const requested = params?._meta?.['temporal.tools'];
    if (requested === undefined)
      return {
        tools: Array.from(tools, ([name, operation]) =>
          toolSchema(name, operation),
        ),
      };
    const names = z
      .array(z.string().min(1))
      .min(1)
      .max(20)
      .safeParse(requested);
    if (!names.success)
      throw new McpError(
        ErrorCode.InvalidParams,
        'An explicit tool selection must contain one to twenty names.',
      );
    return {
      tools: [...new Set(names.data)].flatMap((name) => {
        const entry = tools.get(name);
        return entry ? [toolSchema(name, entry)] : [];
      }),
    };
  });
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
      const artifact =
        result.ok &&
        operation.descriptor.id === artifactOperations.finalize.descriptor.id
          ? artifactResourceLink(result.data)
          : undefined;
      return {
        isError: !result.ok,
        structuredContent: result,
        content: [
          { type: 'text', text: JSON.stringify(result) },
          ...(artifact ? [artifact] : []),
        ],
      };
    },
  );
  return server;
}

/** Serve installed Temporal operations over the process STDIO transport. */
export async function serveOperator(
  ...options: Parameters<typeof createOperatorMcpServer>
) {
  const server = createOperatorMcpServer(...options);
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

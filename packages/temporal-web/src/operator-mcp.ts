import { artifactOperations } from './artifacts.js';
import {
  artifactResourceLink,
  installArtifactResources,
} from './operator-artifact-resources.js';
import { operationJsonSchema } from './discovery.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { createTemporalOperator } from './server/operator.js';
import type { OperationDescriptor } from './operation.js';
import type { OperationEnvelope } from './protocol.js';
import { failureSchema, successSchema } from './protocol.js';

import { startReceiptSchema } from './operator-receipts.js';

type Operations = ReturnType<typeof createTemporalOperator>['operations'];

const operationPurposes: Record<string, string> = {
  'batch.start':
    'Submit a bulk job for exact Runs or a Visibility query. Observe progress with batch.describe.',
  'batch.stop':
    'Stop processing the remaining targets of a batch job. Completed actions remain in effect.',
  'connection.doctor':
    'Check Temporal connectivity, TLS, authentication, namespace access, and the configured Codec Server.',
  'history.compare':
    'Compare two incident captures and report the first divergent History event.',
  'history.corpus.capture':
    'Freeze the encoded Histories for exact Workflow Runs for reproducible replay.',
  'incident.capture':
    'Collect status, redacted History, Task Queue, and Worker evidence for an exact Run.',
  'plan.apply':
    'Recheck a reviewed plan and submit its destructive or bulk action.',
  'plan.prepare':
    'Collect current evidence and prepare a reviewable destructive or bulk action.',
  'receipt.get':
    'Read a persisted Workflow start receipt in the current scope.',
  'receipt.list':
    'List persisted Workflow start receipts in the current scope.',
  'receipt.reconcile':
    'Read Temporal evidence for an operation receipt without resubmitting the original write.',
  'workflow.describe':
    'Describe an exact Workflow Run or the latest Run in a Workflow chain.',
  'workflow.result':
    'Wait for an exact Workflow Run to close and return its typed outcome and Event ID. Optionally follow recorded successor Runs.',
  'workflow.metadata':
    'Query the SDK Worker for registered Workflow message metadata on an exact Run.',
  'workflow.stack-trace':
    'Query the SDK Worker for a standard or enhanced stack trace on an exact Run.',
  'workflow.trace':
    'Read bounded parent, child, and successor edges from authorized Workflow Histories.',
  'reconciliation.prepare':
    'Read an existing Temporal resource and produce an expiring declarative diff.',
  'reconciliation.apply':
    'Apply a reviewed declarative diff after rechecking live state.',
  'workflow.explain':
    'Explain the recorded state of an exact Workflow Run with Event IDs.',
  'workflow.start':
    'Start a Workflow and return the Run ID and request receipt.',
  'workflow.terminate': 'Terminate an exact Workflow Run.',
  'workflow.update':
    'Send a Workflow Update and wait for its requested lifecycle stage.',
};

/** The MCP tool description for an operation, including when it needs a running worker. */
export function operatorToolDescription(descriptor: OperationDescriptor) {
  const base =
    operationPurposes[descriptor.id] ??
    `Temporal ${descriptor.id} (${descriptor.behavior}). Uses the configured operator scope.`;
  return descriptor.requiresWorker
    ? `${base} A worker polling the Workflow's task queue must answer it; with none polling it waits out its deadline and the error reports how many workers were seen polling.`
    : base;
}

export function operatorToolName(operationId: string) {
  return `temporal_${operationId.replaceAll(/[.-]/g, '_')}`;
}

export async function serveOperator(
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

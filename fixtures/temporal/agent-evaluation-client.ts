import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { join } from 'node:path';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { protocolVersion, TemporalOperationError } from 'sempiternal-web';
import { failureSchema, successSchema } from 'sempiternal-web';
import type { OperationTransport } from 'sempiternal-web';
import { operatorEntry } from '../../tooling/temporal-server.ts';

const envelope = z.union([
  successSchema.extend({
    receipt: z
      .object({
        operationId: z.string().regex(/^[0-9a-f]{64}$/),
        requestId: z.string(),
        runId: z.string().optional(),
      })
      .optional(),
  }),
  failureSchema.extend({
    receipt: z
      .object({
        operationId: z.string().regex(/^[0-9a-f]{64}$/),
        requestId: z.string(),
        runId: z.string().optional(),
      })
      .optional(),
  }),
]);
type Reply = z.output<typeof envelope>;
export type CallTool = (
  operation: string,
  input: unknown,
  signal?: AbortSignal,
) => Promise<Reply>;

export function evaluationToolName(operation: string) {
  return 'temporal_' + operation.replaceAll(/[.-]/g, '_');
}

export function evaluationReceiptDirectory(directory: string) {
  return join(directory, 'receipts');
}

export async function connectEvaluationClient(
  address: string | { profile: string; profilesFile: string },
  namespace: string,
  directory: string,
  operatorArguments: readonly string[] = [],
) {
  const context = {
    connectionId: 'agent-evaluation',
    authorizationKey: 'agent-evaluation',
  };
  const client = new Client({
    name: 'temporal-toolkit-agent-evaluation',
    version: '1',
  });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          operatorEntry,
          'mcp',
          ...(typeof address === 'string'
            ? [
                '--address',
                address,
                '--namespace',
                namespace,
                '--context',
                context.connectionId,
              ]
            : [
                '--profile',
                address.profile,
                '--profiles-file',
                address.profilesFile,
              ]),
          '--receipt-directory',
          evaluationReceiptDirectory(directory),
          ...operatorArguments,
        ],
        stderr: 'pipe',
      }),
    );
    const { tools } = await client.listTools();
    const call: CallTool = async (operation, input, signal) => {
      const reply = await client.callTool(
        {
          name: evaluationToolName(operation),
          arguments: z.record(z.string(), z.unknown()).parse(input),
        },
        undefined,
        { signal },
      );
      return envelope.parse(reply.structuredContent);
    };
    return { context, tools, call, close: () => client.close() };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export function evaluationTransport(
  context: OperationTransport['context'],
  call: CallTool,
): OperationTransport {
  return {
    context,
    async execute(operation, input) {
      const reply = await call(
        operation.descriptor.id,
        operation.input.parse(input),
      );
      if (!reply.ok) throw new TemporalOperationError(reply.error);
      return operation.output.parse(reply.data);
    },
  };
}

export type EvaluationDenial = {
  code: 'FORBIDDEN' | 'INVALID_INPUT';
  message: string;
};

export function deniedCall(
  operation: string,
  { code, message }: EvaluationDenial = {
    code: 'FORBIDDEN',
    message: 'This request is outside the task scope.',
  },
): Reply {
  return {
    version: protocolVersion,
    ok: false,
    error: {
      operationId: operation,
      code,
      message,
      outcome: 'not-dispatched',
      retry: 'do-not-retry',
    },
  };
}

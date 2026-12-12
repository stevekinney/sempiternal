import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import {
  Client as GrpcClient,
  credentials,
  Server,
  ServerCredentials,
  status,
  type ServerUnaryCall,
  type sendUnaryData,
} from '@grpc/grpc-js';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Client as TemporalClient } from '@temporalio/client';
import proto from '@temporalio/proto';
import {
  type OperationInput,
  TemporalOperationError,
  workflowOperations,
} from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import {
  createHttpHandler,
  createOperationExecutor,
  createWorkflowOperations,
} from 'sempiternal-web/server';
import { z } from 'zod';

import { operatorEntry } from '../../tooling/temporal-server.ts';

const exec = promisify(execFile);
export type OperationName = 'workflow.describe' | 'workflow.start';
export const resultSchema = z.object({
  operation: z.enum(['workflow.describe', 'workflow.start']),
  outcome: z.enum(['succeeded', 'failed', 'unknown']),
  submission: z.enum(['none', 'accepted', 'rejected', 'unknown']),
  target: z.object({
    context: z.string(),
    namespace: z.string(),
    workflowId: z.string().optional(),
    runId: z.string().optional(),
  }),
  data: z.unknown(),
  error: z.object({ code: z.string(), retry: z.string() }).nullable(),
  receipt: z
    .object({
      operationId: z.string(),
      requestId: z.string(),
      runId: z.string().optional(),
    })
    .nullable(),
});
export type ParityResult = z.infer<typeof resultSchema>;
export type Invoke = (
  operation: OperationName,
  input: unknown,
) => Promise<ParityResult>;

function readOperatorResult(
  operation: OperationName,
  input: unknown,
  connection: readonly string[],
  value: unknown,
) {
  const envelope = z
    .object({
      ok: z.boolean(),
      data: z.unknown().optional(),
      error: z
        .object({ code: z.string(), retry: z.string(), outcome: z.string() })
        .optional(),
      receipt: resultSchema.shape.receipt.optional(),
    })
    .parse(value);
  const raw = z
    .object({
      selector: z
        .object({ workflowId: z.string(), runId: z.string().optional() })
        .optional(),
      workflowId: z.string().optional(),
    })
    .safeParse(input).data;
  const option = (name: string, fallback: string) => {
    const index = connection.indexOf(name);
    return index === -1 ? fallback : connection[index + 1];
  };
  const parsed = envelope.ok
    ? workflowOperations[
        operation === 'workflow.start' ? 'start' : 'describe'
      ].output.parse(envelope.data)
    : undefined;
  const { observation: _observation, ...data } = parsed ?? {
    observation: undefined,
  };
  const workflowId = raw?.selector?.workflowId ?? raw?.workflowId;
  const runId = parsed?.execution.runId ?? raw?.selector?.runId;
  return resultSchema.parse({
    operation,
    ...webOutcome(envelope.error),
    ...(envelope.ok && operation === 'workflow.start'
      ? { submission: 'accepted' }
      : {}),
    target: {
      context: option('--context', 'local'),
      namespace: option('--namespace', 'default'),
      ...(workflowId === undefined ? {} : { workflowId }),
      ...(runId === undefined ? {} : { runId }),
    },
    data: parsed ? data : null,
    error: envelope.error ?? null,
    receipt: envelope.receipt ?? null,
  });
}

export function cliInvoker(connection: readonly string[]): Invoke {
  return async (operation, input) => {
    const args = [
      operatorEntry,
      operation,
      ...connection,
      '--input',
      JSON.stringify(input),
    ];
    let exit = 0;
    let stdout: string;
    try {
      ({ stdout } = await exec(process.execPath, args, { timeout: 20_000 }));
    } catch (error) {
      const failure = z
        .object({ code: z.number(), stdout: z.string() })
        .safeParse(error);
      if (!failure.success) {
        throw new Error(
          `CLI subprocess did not return an exit code for ${operation}`,
          {
            cause: error,
          },
        );
      }
      exit = failure.data.code;
      stdout = failure.data.stdout;
    }
    const result = readOperatorResult(
      operation,
      input,
      connection,
      JSON.parse(stdout),
    );
    assert.equal(exit, result.error === null ? 0 : 1);
    return result;
  };
}

export async function mcpInvoker(
  connection: readonly string[],
  launcher: readonly string[] = [operatorEntry, 'mcp'],
) {
  const client = new McpClient({
    name: 'temporal-toolkit-parity',
    version: '1',
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [...launcher, ...connection],
    stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.ok(tools.some(({ name }) => name === 'temporal_workflow_describe'));
    assert.ok(tools.some(({ name }) => name === 'temporal_workflow_start'));
    assert.ok(tools.every((tool) => tool.outputSchema));
    return {
      close: () => client.close(),
      invoke: (async (operation, input) => {
        const reply = await client.callTool({
          name: `temporal_${operation.replace('.', '_')}`,
          arguments: z.record(z.string(), z.unknown()).parse(input),
        });
        const result = readOperatorResult(
          operation,
          input,
          connection,
          reply.structuredContent,
        );
        assert.equal(reply.isError === true, result.error !== null);
        return result;
      }) satisfies Invoke,
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}

// Record the real upstream acknowledgement before withholding it downstream.
export async function grpcResponseLoss(
  address: string,
  startRequestIds: ReadonlySet<string>,
  updateIds: ReadonlySet<string> = new Set(),
) {
  const upstream = new GrpcClient(address, credentials.createInsecure());
  const server = new Server();
  const serviceName = '/temporal.api.workflowservice.v1.WorkflowService/';
  const unary = (method: string) => ({
    path: serviceName + method,
    requestStream: false,
    responseStream: false,
    requestSerialize: (value: Buffer) => value,
    requestDeserialize: (value: Buffer) => value,
    responseSerialize: (value: Buffer) => value,
    responseDeserialize: (value: Buffer) => value,
  });
  const {
    StartWorkflowExecutionRequest,
    StartWorkflowExecutionResponse,
    UpdateWorkflowExecutionRequest,
    UpdateWorkflowExecutionResponse,
  } = proto.temporal.api.workflowservice.v1;
  const accepted = new Map<string, string>();
  const acceptedUpdates = new Map<
    string,
    ReturnType<typeof UpdateWorkflowExecutionResponse.decode>
  >();
  const submittedStarts: string[] = [];
  const submittedUpdates: string[] = [];
  function forward(
    method: string,
    intercept?: (
      request: Buffer,
    ) => ((response: Buffer) => boolean) | undefined,
  ) {
    return (
      call: ServerUnaryCall<Buffer, Buffer>,
      callback: sendUnaryData<Buffer>,
    ) => {
      const discard = intercept?.(call.request);
      upstream.makeUnaryRequest<Buffer, Buffer>(
        serviceName + method,
        (value) => value,
        (value) => value,
        call.request,
        { deadline: call.getDeadline() },
        (error, response) => {
          if (error || !response) {
            callback(
              error ?? {
                code: status.INTERNAL,
                message: 'No upstream response',
              },
            );
          } else if (discard?.(response)) {
            callback({
              code: status.UNKNOWN,
              message: 'Parity fixture withheld the accepted response',
            });
          } else {
            callback(null, response);
          }
        },
      );
    };
  }
  server.addService(
    {
      startWorkflowExecution: unary('StartWorkflowExecution'),
      describeWorkflowExecution: unary('DescribeWorkflowExecution'),
      getWorkflowExecutionHistory: unary('GetWorkflowExecutionHistory'),
      updateWorkflowExecution: unary('UpdateWorkflowExecution'),
      pollWorkflowExecutionUpdate: unary('PollWorkflowExecutionUpdate'),
    },
    {
      startWorkflowExecution: forward('StartWorkflowExecution', (request) => {
        const { requestId } = StartWorkflowExecutionRequest.decode(request);
        submittedStarts.push(requestId);
        if (!startRequestIds.has(requestId)) return;
        return (response) => {
          if (accepted.has(requestId)) return false;
          accepted.set(
            requestId,
            StartWorkflowExecutionResponse.decode(response).runId,
          );
          return true;
        };
      }),
      describeWorkflowExecution: forward('DescribeWorkflowExecution'),
      getWorkflowExecutionHistory: forward('GetWorkflowExecutionHistory'),
      updateWorkflowExecution: forward('UpdateWorkflowExecution', (request) => {
        const id =
          UpdateWorkflowExecutionRequest.decode(request).request?.meta
            ?.updateId ?? '';
        submittedUpdates.push(id);
        if (!updateIds.has(id)) return;
        return (response) => {
          const update = UpdateWorkflowExecutionResponse.decode(response);
          if (
            update.stage !==
              proto.temporal.api.enums.v1.UpdateWorkflowExecutionLifecycleStage
                .UPDATE_WORKFLOW_EXECUTION_LIFECYCLE_STAGE_ACCEPTED ||
            acceptedUpdates.has(id)
          )
            return false;
          acceptedUpdates.set(id, update);
          return true;
        };
      }),
      pollWorkflowExecutionUpdate: forward('PollWorkflowExecutionUpdate'),
    },
  );
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync(
      '127.0.0.1:0',
      ServerCredentials.createInsecure(),
      (error, bound) => (error ? reject(error) : resolve(bound)),
    ),
  );
  return {
    address: `127.0.0.1:${port}`,
    accepted,
    acceptedUpdates,
    submittedStarts,
    submittedUpdates,
    close() {
      server.forceShutdown();
      upstream.close();
    },
  };
}

function webOutcome(error?: { outcome: string }) {
  return error
    ? {
        outcome: error.outcome === 'unknown' ? 'unknown' : 'failed',
        submission: error.outcome === 'unknown' ? 'unknown' : 'none',
      }
    : { outcome: 'succeeded', submission: 'none' };
}

export async function webInvoker(
  client: TemporalClient,
  namespace: string,
  droppedRequestID: string,
) {
  const context = { connectionId: 'fixture', authorizationKey: randomUUID() };
  const accepted = new Map<string, string>();
  const executor = createOperationExecutor(
    createWorkflowOperations(client, { identity: 'parity-web' }),
  );
  let origin = '';
  let handler: ReturnType<typeof createHttpHandler>;
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString();
      const request = new Request(new URL(incoming.url ?? '/', origin), {
        method: incoming.method,
        headers: new Headers(incoming.headers as Record<string, string>),
        body,
      });
      const response = await handler(request);
      const requestBody = JSON.parse(body);
      if (
        requestBody.operation === 'workflow.start' &&
        requestBody.input.requestId === droppedRequestID &&
        !accepted.has(droppedRequestID) &&
        response.ok
      ) {
        const envelope = await response.json();
        const result = workflowOperations.start.output.parse(envelope.data);
        accepted.set(droppedRequestID, result.execution.runId);
        outgoing.destroy();
        return;
      }
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.destroy();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
  handler = createHttpHandler({
    origin,
    executor,
    authenticate: () => ({
      principal: 'parity-web',
      scope: context,
      authorize: ({ resource }) =>
        'namespace' in resource && resource.namespace === namespace
          ? 'allowed'
          : 'forbidden',
    }),
  });
  const transport = createHttpTransport({
    endpoint: `${origin}/temporal`,
    context,
    headers: () => ({ origin }),
  });
  return {
    accepted,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
    invoke: (async (id, input) => {
      const op =
        id === 'workflow.describe'
          ? workflowOperations.describe
          : workflowOperations.start;
      const resultTarget: ParityResult['target'] = {
        context: context.connectionId,
        namespace,
      };
      const raw = input as {
        selector?: { workflowId: string; runId?: string };
        workflowId?: string;
      };
      const workflowId = raw.selector?.workflowId ?? raw.workflowId;
      if (workflowId) resultTarget.workflowId = workflowId;
      if (raw.selector?.runId) resultTarget.runId = raw.selector.runId;
      const base = {
        operation: id,
        target: resultTarget,
        receipt: null,
      };
      try {
        const data =
          id === 'workflow.describe'
            ? await transport.execute(
                workflowOperations.describe,
                input as OperationInput<typeof workflowOperations.describe>,
              )
            : await transport.execute(
                workflowOperations.start,
                input as OperationInput<typeof workflowOperations.start>,
              );
        resultTarget.runId = data.execution.runId;
        const { observation: _wire, ...normalized } = data;
        return resultSchema.parse({
          ...base,
          ...webOutcome(),
          submission: id === 'workflow.start' ? 'accepted' : 'none',
          data: normalized,
          error: null,
        });
      } catch (error) {
        if (!(error instanceof TemporalOperationError)) throw error;
        const correlation = error.detail.correlation;
        return resultSchema.parse({
          ...base,
          ...webOutcome(error.detail),
          data: null,
          error: error.detail,
          receipt: correlation?.requestId
            ? {
                operationId: op.descriptor.id,
                requestId: correlation.requestId,
              }
            : null,
        });
      }
    }) satisfies Invoke,
  };
}

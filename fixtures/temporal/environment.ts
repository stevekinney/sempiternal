import { TemporalOperationError } from 'temporal-gateway';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import {
  defineSearchAttributeKey,
  SearchAttributeType,
} from '@temporalio/common';
import proto from '@temporalio/proto';
import { z } from 'zod';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import {
  bundleWorkflowCode,
  DefaultLogger,
  Runtime,
  Worker,
} from '@temporalio/worker';
import {
  isolateTemporalCli,
  temporalExecutable,
} from '../../tooling/temporal-cli.ts';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import type { probeWorkflow } from './workflows.ts';

export const probeDefinition = {
  workflowType: 'probeWorkflow',
  initialValue: 'ready',
  timeoutSeconds: 30,
  completionSignal: 'finishProbe',
  completionValue: 'complete',
} as const;

export const searchAttributes = Object.values(SearchAttributeType).map((type) =>
  defineSearchAttributeKey(`Toolkit${type}`, type),
);

export async function until<T>(
  description: string,
  read: (signal: AbortSignal) => Promise<T>,
  accepted: (result: T) => boolean,
  milliseconds = 20_000,
): Promise<T> {
  const signal = AbortSignal.timeout(milliseconds);
  try {
    while (!signal.aborted) {
      const value = await read(signal);
      if (accepted(value)) return value;
      await setTimeout(100, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  throw new Error(`Timed out observing ${description}`);
}

export const operationErrorMatches =
  (
    code: TemporalOperationError['detail']['code'],
    outcome?: TemporalOperationError['detail']['outcome'],
  ) =>
  (error: unknown) =>
    error instanceof TemporalOperationError &&
    error.detail.code === code &&
    (outcome === undefined || error.detail.outcome === outcome);

/** Start the toolkit binary and wait for its confirmed gRPC endpoint. */
async function startToolkitServer(executable: string, namespaces: string[]) {
  const child = spawn(
    executable,
    [
      'server',
      'start',
      '--port',
      '0',
      ...namespaces.flatMap((name) => ['--namespace', name]),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const output = createInterface({ input: child.stdout });
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    diagnostics = (diagnostics + chunk).slice(-8192);
  });
  const closed = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    error?: Error;
  }>((resolve) => {
    let error: Error | undefined;
    child.once('error', (failure) => {
      error = failure;
    });
    child.once('close', (code, signal) => resolve({ code, signal, error }));
  });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM');
    const { code, signal, error } = await closed;
    if (code !== 0) {
      throw new Error(
        `Toolkit Temporal server exited (${code ?? signal}): ${diagnostics}`,
        { cause: error },
      );
    }
  };
  try {
    const line = once(output, 'line', { signal: AbortSignal.timeout(20_000) });
    const readiness = await Promise.race([
      line,
      closed.then(({ error }) => {
        throw new Error('Toolkit Temporal server exited before readiness', {
          cause: error,
        });
      }),
    ]);
    const { address } = z
      .object({
        address: z.string().regex(/^127\.0\.0\.1:[1-9][0-9]*$/),
        namespaces: z
          .array(z.string())
          .refine(
            (names) =>
              names.length === namespaces.length &&
              names.every((name, index) => name === namespaces[index]),
          ),
      })
      .parse(JSON.parse(readiness[0]));
    return { address, [Symbol.asyncDispose]: stop };
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM');
    await closed;
    throw new Error(
      `Toolkit Temporal server did not become ready: ${diagnostics}`,
      { cause: error },
    );
  } finally {
    output.close();
  }
}

async function startPinnedFixtureServer(
  namespace: string,
  handlerNamespace: string,
  options: { database?: string; flags?: readonly string[] },
) {
  return TestWorkflowEnvironment.createLocal({
    server: {
      executable: { type: 'existing-path', path: await temporalExecutable() },
      ip: '127.0.0.1',
      namespace,
      ui: false,
      dbFilename: options.database,
      log: { format: 'pretty', level: 'error' },
      searchAttributes,
      extraArgs: [
        ...(await isolateTemporalCli()),
        '--namespace',
        handlerNamespace,
        ...(options.flags ?? []).flatMap((flag) => [
          '--dynamic-config-value',
          flag,
        ]),
      ],
    },
  });
}

export async function withTemporalFixture<T>(
  assertions: (context: {
    environment: TestWorkflowEnvironment;
    namespace: string;
    handlerNamespace: string;
    prefix: string;
    taskQueue: string;
    probe: { workflowId: string; runId: string };
    workflowBundle: WorkflowBundleWithSourceMap;
  }) => Promise<T>,
  options:
    | { database?: string; flags?: readonly string[]; serverExecutable?: never }
    | { serverExecutable: string; database?: never; flags?: never } = {},
) {
  const prefix = `toolkit-${randomUUID()}`;
  const namespace = prefix;
  const handlerNamespace = `${prefix}-nexus`;
  const taskQueue = `${prefix}-workflow`;

  const workerLogs: string[] = [];
  Runtime.install({
    workerHeartbeatInterval: '1s',
    logger: new DefaultLogger('WARN', ({ level, message }) => {
      // SDK metadata can include application identifiers and payload context.
      workerLogs.push(`${level} ${message.split('\n')[0]?.slice(0, 320)}`);
      if (workerLogs.length > 40) workerLogs.shift();
    }),
  });

  await using server = options.serverExecutable
    ? await startToolkitServer(options.serverExecutable, [
        namespace,
        handlerNamespace,
      ])
    : undefined;
  const environment = server
    ? await TestWorkflowEnvironment.createFromExistingServer({
        address: server.address,
        namespace,
      })
    : await startPinnedFixtureServer(namespace, handlerNamespace, options);
  try {
    const health = await environment.connection.healthService.check({
      service: '',
    });
    if (health.status !== 1)
      throw new Error('Temporal frontend is not serving');
    await Promise.all(
      [namespace, handlerNamespace].map((name) =>
        environment.connection.workflowService.describeNamespace({
          namespace: name,
        }),
      ),
    );
    if (server) {
      await environment.connection.operatorService.addSearchAttributes({
        namespace,
        searchAttributes: Object.fromEntries(
          searchAttributes.map(({ name, type }) => [
            name,
            proto.temporal.api.enums.v1.IndexedValueType[
              `INDEXED_VALUE_TYPE_${type}`
            ],
          ]),
        ),
      });
    }
    const schema =
      await environment.connection.operatorService.listSearchAttributes({
        namespace,
      });
    if (
      !searchAttributes.every(
        ({ name }) => schema.customAttributes?.[name] !== undefined,
      )
    ) {
      throw new Error(
        'The Temporal fixture Search Attribute schema is incomplete',
      );
    }

    const workflowBundle = await bundleWorkflowCode({
      workflowsPath: fileURLToPath(new URL('./workflows.ts', import.meta.url)),
      logger: Runtime.instance().logger,
    });
    const worker = await Worker.create({
      connection: environment.nativeConnection,
      namespace,
      taskQueue,
      activities: { echoActivity: async (value: string) => value },
      workflowBundle,
    });
    return await worker.runUntil(async () => {
      const workflowId = `${prefix}-probe`;
      const handle = await environment.client.workflow.start<
        typeof probeWorkflow
      >(probeDefinition.workflowType, {
        workflowId,
        taskQueue,
        args: [probeDefinition.initialValue],
        workflowExecutionTimeout: probeDefinition.timeoutSeconds * 1000,
      });
      const runId = handle.firstExecutionRunId;
      const readiness = await environment.connection.withDeadline(
        Date.now() + 10_000,
        () => handle.query<string>('probeState'),
      );
      if (readiness !== probeDefinition.initialValue)
        throw new Error('Unexpected Worker readiness response');
      await handle.signal(
        probeDefinition.completionSignal,
        probeDefinition.completionValue,
      );
      const result = await environment.connection.withDeadline(
        Date.now() + 10_000,
        () => handle.result(),
      );
      if (result !== probeDefinition.completionValue)
        throw new Error('Probe did not complete with its signal value');
      return assertions({
        environment,
        namespace,
        handlerNamespace,
        prefix,
        taskQueue,
        probe: { workflowId, runId },
        workflowBundle,
      });
    });
  } catch (error) {
    if (workerLogs.length) console.error(workerLogs.join('\n'));
    throw error;
  } finally {
    await environment.teardown();
  }
}

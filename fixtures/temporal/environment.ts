import { TemporalOperationError } from 'sempiternal-web';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import {
  defineSearchAttributeKey,
  SearchAttributeType,
} from '@temporalio/common';
import proto from '@temporalio/proto';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import {
  bundleWorkflowCode,
  DefaultLogger,
  Runtime,
  Worker,
} from '@temporalio/worker';
import {
  startTemporalServer as startPublicTemporalServer,
  type TemporalServerOptions,
} from 'sempiternal-web/testing/server';
import { toolkitExecutable } from '../../tooling/temporal-server.ts';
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

/**
 * Run `work` until the test is abandoned. A test that times out keeps running, so
 * reject then, and let the caller's `finally` blocks stop what holds the process open.
 */
export async function unlessAbandoned<T>(
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const abandoned = Promise.withResolvers<never>();
  const abandon = () => abandoned.reject(signal.reason);
  signal.addEventListener('abort', abandon, { once: true });
  try {
    return await Promise.race([work(), abandoned.promise]);
  } finally {
    signal.removeEventListener('abort', abandon);
  }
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

export type FixtureServerOptions = TemporalServerOptions;

/** Keep the fixture's local build-and-launch behavior for existing callers. */
export async function startTemporalServer(
  namespaces: readonly string[],
  options: FixtureServerOptions = {},
) {
  return startPublicTemporalServer(namespaces, {
    ...options,
    serverExecutable:
      options.serverExecutable ??
      process.env.TEMPORAL_NATIVE_EXECUTABLE ??
      (await toolkitExecutable()),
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
  {
    workerWarningsToStderr,
    ...options
  }: FixtureServerOptions & { workerWarningsToStderr?: boolean } = {},
) {
  const prefix = `toolkit-${randomUUID()}`;
  const namespace = prefix;
  const handlerNamespace = `${prefix}-nexus`;
  const taskQueue = `${prefix}-workflow`;

  const workerLogs: string[] = [];
  Runtime.install({
    workerHeartbeatInterval: '1s',
    ...(workerWarningsToStderr && {
      telemetryOptions: { logging: { forward: {} } },
    }),
    logger: new DefaultLogger('WARN', ({ level, message }) => {
      // SDK metadata can include application identifiers and payload context.
      const line = `${level} ${message.split('\n')[0]?.slice(0, 320)}`;
      if (workerWarningsToStderr) {
        process.stderr.write(line + '\n');
        return;
      }
      workerLogs.push(line);
      if (workerLogs.length > 40) workerLogs.shift();
    }),
  });

  await using server = await startTemporalServer(
    [namespace, handlerNamespace],
    options,
  );
  const environment = await TestWorkflowEnvironment.createFromExistingServer({
    address: server.address,
    namespace,
  });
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

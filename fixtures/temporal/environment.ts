import { TemporalOperationError } from 'temporal-integration';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import {
  defineSearchAttributeKey,
  SearchAttributeType,
} from '@temporalio/common';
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
  options: { database?: string; flags?: readonly string[] } = {},
) {
  const executable = await temporalExecutable();
  const configuration = await isolateTemporalCli();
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

  const environment = await TestWorkflowEnvironment.createLocal({
    server: {
      executable: { type: 'existing-path', path: executable },
      ip: '127.0.0.1',
      namespace,
      ui: false,
      dbFilename: options.database,
      log: { format: 'pretty', level: 'error' },
      searchAttributes,
      extraArgs: [
        ...configuration,
        '--namespace',
        handlerNamespace,
        ...(options.flags ?? []).flatMap((flag) => [
          '--dynamic-config-value',
          flag,
        ]),
      ],
    },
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

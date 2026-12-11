import { advancedSystemInfoOperation } from '../advanced-operations.js';
import {
  operationCapabilitiesOperation,
  type OperationCapability,
} from '../discovery.js';
import { doctorOperation } from '../doctor.js';
import {
  inspectWriteReceiptOperation,
  storedReceiptOperations,
} from '../operation-recovery.js';
import {
  installOperation,
  type InstalledOperation,
  type OperationExecutor,
} from './execute.js';
import { artifactOperations } from '../artifacts.js';
import { hostOperations } from '../host-operations.js';
import { payloadOperations } from '../codecs.js';
import { savedViewOperations } from '../saved-views.js';
import { workflowStreamOperations } from '../workflow-streams.js';
import { workerFleetOperations } from '../worker-fleet.js';
import { taskQueueTelemetryOperation } from '../task-queue-diagnosis.js';
import { workflowOperations } from '../workflow.js';

const hostConfiguredOperations = new Set(
  [
    ...Object.values(artifactOperations),
    ...Object.values(hostOperations),
    ...Object.values(payloadOperations),
    ...Object.values(savedViewOperations),
    ...Object.values(storedReceiptOperations),
    inspectWriteReceiptOperation,
    ...Object.values(workflowStreamOperations),
    ...Object.values(workerFleetOperations),
    doctorOperation,
    taskQueueTelemetryOperation,
    workflowOperations.exportHistory,
  ].map(({ descriptor }) => descriptor.id),
);

const advertisedFlags = {
  schedule: 'supportsSchedules',
  'task-queue-versioning': 'buildIdBasedVersioning',
} as const;

export function installOperationCapabilities(
  operations: readonly InstalledOperation[],
  execute: OperationExecutor['execute'],
  requirePlan: readonly string[] = [],
) {
  const planOnly = new Set(requirePlan);
  return installOperation(
    operationCapabilitiesOperation,
    async ({ namespace, checks }, context) => {
      const { request, signal, deadline } = context;
      let system: ReturnType<typeof readSystem> | undefined;
      async function readSystem() {
        const result = await execute(
          advancedSystemInfoOperation.descriptor.id,
          {},
          request.scope,
          request,
          {
            signal,
            timeoutMs: Math.max(1, deadline - Date.now()),
          },
        );
        return result.ok
          ? advancedSystemInfoOperation.output.parse(result.data)
          : undefined;
      }
      const evidence = await Promise.all(
        checks.map(
          async ({ operation, input }): Promise<OperationCapability> => {
            const installed = operations.find(
              ({ descriptor }) => descriptor.id === operation,
            );
            if (!installed)
              return {
                operation,
                installation: hostConfiguredOperations.has(operation)
                  ? 'host-configuration-required'
                  : 'unknown-operation',
                authorization: 'not-applicable',
              };
            const access = await installed.inspect?.(
              input,
              namespace,
              request,
              signal,
            );
            if (access?.authorization !== 'allowed')
              return {
                operation,
                installation: 'installed',
                authorization: access?.authorization ?? 'unknown',
              };
            const { family } = installed.descriptor;
            const flag =
              family === 'schedule' || family === 'task-queue-versioning'
                ? advertisedFlags[family]
                : undefined;
            const information = flag
              ? await (system ??= readSystem())
              : undefined;
            return {
              operation,
              installation: 'installed',
              authorization: access.authorization,
              capability: access.capability,
              dispatch: planOnly.has(operation)
                ? 'review-plan-required'
                : 'direct',
              ...(flag &&
                information?.capabilities.state === 'reported' && {
                  serverSupport: {
                    state: information.capabilities.flags[flag]
                      ? 'advertised'
                      : 'not-advertised',
                    source: 'temporal-system-info',
                    serverVersion: information.serverVersion,
                  },
                }),
            };
          },
        ),
      );
      return { observedAt: Date.now(), checks: evidence };
    },
  );
}

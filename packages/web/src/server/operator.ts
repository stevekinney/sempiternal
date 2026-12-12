import { installArtifactOperations } from './artifacts.js';
import { installOperationPlans } from './operation-plans.js';
import { canReviewOperation } from '../operation-plans.js';
import type { ApplicationManifest } from '../application-manifest.js';
import { installResetPlans } from './reset-plans.js';
import { installSavedViews } from './saved-views.js';
import {
  compareIncidentHistories,
  historyCompareOperation,
} from '../history-comparison.js';
import { describeOperationSchemas, schemaOperation } from '../discovery.js';
import type { RequestContext } from './authorization.js';
import {
  installDurableWriteReceipts,
  installWriteReceiptInspection,
} from '../durable-write-receipts.js';
import { installHostOperations } from './host-operations.js';
import type { HostOperationHandlers } from './host-operations.js';
import { doctorOperation } from '../doctor.js';
import type { DoctorReport } from '../doctor.js';
import type { Client } from '@temporalio/client';
import type { DataConverter } from '@temporalio/common';
import { createActivityOperations } from './activities.js';
import { createAdministrationOperations } from './administration.js';
import { createClusterOperations } from './cluster.js';
import {
  createOperationExecutor,
  createOperationExecutorWithReviewedDispatch,
  installOperation,
} from './execute.js';
import type { CallContext } from './execute.js';
import { installIncidentCapture } from './incident.js';
import { createNexusOperations } from './nexus.js';
import { installReplayCorpusCapture } from './replay-corpus.js';
import { createPayloadOperations } from './payload-operations.js';
import { createWorkerOperations } from './workers.js';
import { createWorkflowControlOperations } from './workflow-controls.js';
import { createWorkflowStreamOperations } from './workflow-streams.js';
import { installWorkflowExplain } from './workflow-explain.js';
import { installApprovalOperations } from './approval.js';
import type { ApprovalOperationOptions } from './approval.js';
import { installReceiptRecovery } from './operation-recovery.js';
import { installReconciliation } from './reconciliation.js';
import { createTemporalReconciliationAdapter } from './reconciliation-adapters.js';
import { installStoredReceipts } from '../operator-receipts.js';
import { createWorkflowObservationOperations } from './workflow-observations.js';
import { createTaskQueueVersioningOperations } from './task-queue-versioning.js';
import { createAdvancedOperations } from './advanced-operations.js';
import { installTrustedExtensions } from './trusted-extensions.js';
import type { TrustedOperatorExtension } from './trusted-extensions.js';
import { installWorkerDiagnosis } from './worker-presence.js';
import { createWorkflowOperations } from './workflow.js';
import { installWorkerFleet, type WorkerFleetAdapter } from './worker-fleet.js';
import { installOperationCapabilities } from './operation-capabilities.js';
import { installProjectStatus } from './project-status.js';
import {
  installTaskQueueDiagnosis,
  type TaskQueueTelemetry,
} from './task-queue-diagnosis.js';

export type TemporalOperatorOptions = {
  identity: string;
  /** Capability checks for the profile-backed CLI and MCP host. HTTP hosts set these on each request. */
  capability?: RequestContext['capability'];
  taskQueueTelemetry?: TaskQueueTelemetry;
  workerFleet?: WorkerFleetAdapter;
  applicationManifest?: ApplicationManifest;
  /** Policy for the durable approval operations. */
  approvals?: ApprovalOperationOptions;
  viewsDirectory?: string;
  artifactStore?: Parameters<typeof installArtifactOperations>[0];
  receiptStore?: Parameters<typeof installStoredReceipts>[0];
  extensions?: readonly TrustedOperatorExtension[];
  host?: {
    handlers: HostOperationHandlers;
    close?(): Promise<void>;
    waitForLogin?(preset: string): Promise<void>;
  };
  doctor?: (namespace: string, context: CallContext) => Promise<DoctorReport>;
  dataConverter?: DataConverter;
  historyExportMetadata?: Parameters<
    typeof createWorkflowOperations
  >[1]['historyExportMetadata'];
  authorizeActivityToken?: Parameters<
    typeof createActivityOperations
  >[1]['authorizeActivityToken'];
  payloads?: Parameters<typeof createPayloadOperations>[0];
  workflowStreams?: Parameters<typeof createWorkflowStreamOperations>[0];
  execution?: Parameters<typeof createOperationExecutor>[1];
};

/** Assemble the gateway adapters for use by an authenticated host transport. */
export function createTemporalOperator(
  client: Client,
  options: TemporalOperatorOptions,
) {
  for (const operationId of options.execution?.planOnly ?? []) {
    if (!canReviewOperation(operationId))
      throw new Error(`No registered review plan can dispatch ${operationId}`);
  }
  const doctor = options.doctor;
  const operations = [
    ...(options.host ? installHostOperations(options.host.handlers) : []),
    ...(options.workerFleet ? installWorkerFleet(options.workerFleet) : []),
    ...(doctor
      ? [
          installOperation(doctorOperation, ({ namespace }, context) =>
            doctor(namespace, context),
          ),
        ]
      : []),
    ...createWorkflowOperations(client, options),
    ...createWorkflowObservationOperations(client),
    ...createWorkflowControlOperations(client, options.identity),
    ...createWorkerOperations(client, options.identity),
    ...createTaskQueueVersioningOperations(client),
    ...createAdvancedOperations(client),
    ...installTrustedExtensions(options.extensions),
    ...createActivityOperations(client, options),
    ...createAdministrationOperations(client, options),
    ...createClusterOperations(client.connection),
    ...createNexusOperations(client, options),
    ...(options.payloads ? createPayloadOperations(options.payloads) : []),
    ...(options.workflowStreams
      ? createWorkflowStreamOperations(options.workflowStreams)
      : []),
  ];
  operations.push(
    ...installResetPlans(
      (...arguments_) => executor.execute(...arguments_),
      (...arguments_) => executeReviewed(...arguments_),
    ),
    ...installOperationPlans(
      (...arguments_) => executor.execute(...arguments_),
      (...arguments_) => executeReviewed(...arguments_),
    ),
    installReceiptRecovery((...arguments_) => executor.execute(...arguments_)),
    ...installReconciliation(
      createTemporalReconciliationAdapter((...arguments_) =>
        executor.execute(...arguments_),
      ),
    ),
    ...(options.receiptStore
      ? [
          ...installStoredReceipts(options.receiptStore),
          installWriteReceiptInspection(options.receiptStore),
        ]
      : []),
    ...(options.artifactStore
      ? installArtifactOperations(options.artifactStore, (...arguments_) =>
          executor.execute(...arguments_),
        )
      : []),
    ...(options.viewsDirectory
      ? installSavedViews(options.viewsDirectory, (...arguments_) =>
          executor.execute(...arguments_),
        )
      : []),
    installOperation(historyCompareOperation, async (input) =>
      compareIncidentHistories(input),
    ),
    installReplayCorpusCapture((...arguments_) =>
      executor.execute(...arguments_),
    ),
    ...installTaskQueueDiagnosis(
      (...arguments_) => executor.execute(...arguments_),
      options.taskQueueTelemetry,
    ),
    installWorkflowExplain((...arguments_) => executor.execute(...arguments_)),
    ...installApprovalOperations(
      (...arguments_) => executor.execute(...arguments_),
      { ...options.approvals, dataConverter: options.dataConverter },
    ),
    installIncidentCapture((...arguments_) => executor.execute(...arguments_)),
    installProjectStatus(
      (...arguments_) => executor.execute(...arguments_),
      doctor !== undefined,
    ),
    installOperationCapabilities(
      operations,
      (...arguments_) => executor.execute(...arguments_),
      options.execution?.planOnly,
    ),
    installOperation(schemaOperation, async () =>
      schemaOperation.output.parse(describeOperationSchemas(operations)),
    ),
  );
  // Operations a worker must answer report, on timeout, whether any worker is polling.
  const { executor, executeReviewed } =
    createOperationExecutorWithReviewedDispatch(
      installWorkerDiagnosis(
        options.receiptStore
          ? installDurableWriteReceipts(operations, options.receiptStore)
          : operations,
        (...arguments_) => executor.execute(...arguments_),
      ),
      options.execution,
    );
  return {
    operations: operations.map(({ descriptor, input, output }) => ({
      descriptor,
      input,
      output,
    })),
    executor,
  };
}

import type { Client } from '@temporalio/client';
import type { DataConverter } from '@temporalio/common';
import { createActivityOperations } from './activities.js';
import { createAdministrationOperations } from './administration.js';
import { createClusterOperations } from './cluster.js';
import { createOperationExecutor } from './execute.js';
import { createNexusOperations } from './nexus.js';
import { createPayloadOperations } from './payload-operations.js';
import { createWorkerOperations } from './workers.js';
import { createWorkflowControlOperations } from './workflow-controls.js';
import { createWorkflowStreamOperations } from './workflow-streams.js';
import { createWorkflowOperations } from './workflow.js';

export type TemporalOperatorOptions = {
  identity: string;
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
  const operations = [
    ...createWorkflowOperations(client, options),
    ...createWorkflowControlOperations(client, options.identity),
    ...createWorkerOperations(client, options.identity),
    ...createActivityOperations(client, options),
    ...createAdministrationOperations(client, options),
    ...createClusterOperations(client.connection),
    ...createNexusOperations(client, options),
    ...(options.payloads ? createPayloadOperations(options.payloads) : []),
    ...(options.workflowStreams
      ? createWorkflowStreamOperations(options.workflowStreams)
      : []),
  ];
  return {
    operations,
    executor: createOperationExecutor(operations, options.execution),
  };
}

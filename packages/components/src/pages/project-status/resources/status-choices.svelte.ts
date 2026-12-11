import type { ReadResource } from 'temporal-svelte';
import {
  workerOperations,
  workflowOperations,
  type OperationTransport,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import { createReadOperation } from '../../../resources/read-operation.svelte.js';

type Options = {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
};

export type QueueChoice = { name: string };
export type RunChoice = {
  runId: string;
  workflowId: string;
  status: string;
};

/**
 * Task Queues cannot be listed, so the ones offered are the queues the namespace's workers report
 * (`worker.list`). A queue with a backlog and no workers is not offered here.
 */
export function createQueueChoices(
  options: Options,
): ReadResource<{ entries: { taskQueue: string }[] }> {
  return createReadOperation({
    operation: workerOperations.list,
    ...options,
    readInput: () => ({
      namespace: options.scope().namespace ?? '',
      pageSize: 100,
    }),
    enabled: () => options.scope().namespace !== undefined,
  });
}

/** The most recent runs of the namespace, from a plain Visibility page. */
export function createRunChoices(options: Options) {
  return createReadOperation({
    operation: workflowOperations.search,
    ...options,
    readInput: () => ({
      criteria: { namespace: options.scope().namespace ?? '', query: '' },
      pageSize: 12,
    }),
    enabled: () => options.scope().namespace !== undefined,
  });
}

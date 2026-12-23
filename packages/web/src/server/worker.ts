import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { Worker } from '@temporalio/worker';
import {
  createCustomerWorkerAdapter,
  type TemporalWorkerAdapter,
  type TemporalWorkerAdapterOptions,
} from './customer-worker.js';

export {
  currentWorkerAttempt,
  TemporalWorkerError,
  type TemporalWorkerAdapter,
  type TemporalWorkerAdapterOptions,
  type TemporalWorkerAttempt,
  type TemporalWorkerCapabilities,
  type TemporalWorkerEnrollment,
  type TemporalWorkerErrorCode,
  type TemporalWorkerStatus,
  type TemporalWorkerStopReason,
} from './customer-worker.js';

const { version: sdkVersion } = createRequire(import.meta.url)(
  '@temporalio/worker/package.json',
) as { version: string };

/** Host approved Temporal Activities in this process under the Worker contract. */
export function createTemporalWorkerAdapter(
  options: TemporalWorkerAdapterOptions,
): TemporalWorkerAdapter {
  return createCustomerWorkerAdapter(options, {
    createWorker: (workerOptions) => Worker.create(workerOptions),
    now: () => performance.now(),
    sdkVersion,
    pollMilliseconds: 250,
  });
}

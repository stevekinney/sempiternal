import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { Worker } from '@temporalio/worker';
import {
  createCustomerWorkerAdapter,
  type CustomerWorkerRuntime,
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

export {
  createCustomerActivityGuard,
  customerActivityFailureTypes,
  CustomerProviderRejection,
  type CustomerActivityBinding,
  type CustomerActivityGuard,
  type CustomerActivityRefusalReason,
  type CustomerActivityVerdict,
  type CustomerActivityVerification,
  type CustomerActivityVerifier,
  type CustomerActivityVerifierRefusal,
  type CustomerConnectionRequest,
  type CustomerConnectionResolver,
  type CustomerProviderSend,
} from './customer-authorization.js';

const { version: sdkVersion } = createRequire(import.meta.url)(
  '@temporalio/worker/package.json',
) as { version: string };

// gRPC CANCELLED, UNKNOWN (how a dropped transport surfaces), DEADLINE_EXCEEDED
// and UNAVAILABLE. Any other status is an answer from the service, including a
// refusal of this call.
const unanswered = new Set([1, 2, 4, 14]);

/** Ask the service for its system information. */
const engineReachable: CustomerWorkerRuntime['engineReachable'] = async (
  connection,
  signal,
) => {
  try {
    await connection.withAbortSignal(signal, () =>
      connection.workflowService.getSystemInfo({}),
    );
    return true;
  } catch (error) {
    const { code } = error as { code?: unknown };
    return typeof code === 'number' && !unanswered.has(code);
  }
};

/** Host approved Temporal Activities in this process under the Worker contract. */
export function createTemporalWorkerAdapter(
  options: TemporalWorkerAdapterOptions,
): TemporalWorkerAdapter {
  return createCustomerWorkerAdapter(options, {
    createWorker: (workerOptions) => Worker.create(workerOptions),
    now: () => performance.now(),
    sdkVersion,
    pollMilliseconds: 250,
    engineReachable,
    engineProbeMilliseconds: 5_000,
  });
}

import { setTimeout } from 'node:timers/promises';

/** Keep a reference like an outstanding network request while waiting for abort. */
export async function waitForNetworkAbort(signal: AbortSignal): Promise<never> {
  try {
    await setTimeout(2_147_483_647, undefined, { signal });
  } catch {
    signal.throwIfAborted();
  }
  throw new Error(
    'The simulated network request completed without being aborted.',
  );
}

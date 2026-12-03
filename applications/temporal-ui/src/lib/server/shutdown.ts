// adapter-node emits `sveltekit:shutdown` on the process when it receives SIGTERM or SIGINT and
// has stopped accepting requests. The listener closes every connection the registry opened.

export type ShutdownEmitter = {
  on(event: 'sveltekit:shutdown', listener: () => unknown): unknown;
};

export const shutdownEvent = 'sveltekit:shutdown';

/**
 * Closes the connections on shutdown. A connection that fails to close is reported and the shutdown
 * goes on: the process is ending, and an unhandled rejection would only replace a clear report with
 * a crash message.
 */
export function registerShutdown(
  emitter: ShutdownEmitter,
  close: () => Promise<void>,
  report: (failure: unknown) => void = (failure) =>
    console.error('Closing the Temporal connections failed:', failure),
): void {
  emitter.on(shutdownEvent, () => close().catch(report));
}

// adapter-node emits `sveltekit:shutdown` on the process when it receives SIGTERM or SIGINT and
// has stopped accepting requests. The listener closes every connection the registry opened.

export type ShutdownEmitter = {
  on(event: 'sveltekit:shutdown', listener: () => unknown): unknown;
};

export const shutdownEvent = 'sveltekit:shutdown';

export function registerShutdown(
  emitter: ShutdownEmitter,
  close: () => Promise<void>,
): void {
  emitter.on(shutdownEvent, () => close());
}

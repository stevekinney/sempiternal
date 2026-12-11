// When the CLI launches the app (`packages/sempiternal-cli/src/ui-launcher.ts`) it sets
// `TEMPORAL_UI_STDIN_LIFETIME=1` and holds the write end of the app's stdin. The pipe closes when
// the CLI exits for any reason, including a kill that runs no handler, and the app then shuts down
// the same way adapter-node does on SIGTERM, so it never outlives the command that started it.
// The pipe is unreferenced: it reports the CLI's exit while the HTTP server keeps the process
// running, and never holds the process open by itself, or the app would wait on the pipe after
// SIGTERM while the CLI waited on the app.

export type LifetimeProcess = {
  readonly env: Record<string, string | undefined>;
  readonly pid: number;
  readonly stdin: {
    once(event: 'end' | 'close', listener: () => void): unknown;
    resume(): unknown;
    unref?(): unknown;
  };
  kill(pid: number, signal: 'SIGTERM'): unknown;
};

export const stdinLifetimeVariable = 'TEMPORAL_UI_STDIN_LIFETIME';

/** Ends the process when its stdin closes, if the launcher asked for it. Returns whether it did. */
export function bindStdinLifetime(target: LifetimeProcess): boolean {
  if (target.env[stdinLifetimeVariable] !== '1') return false;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    target.kill(target.pid, 'SIGTERM');
  };
  target.stdin.once('end', end);
  target.stdin.once('close', end);
  target.stdin.resume();
  target.stdin.unref?.();
  return true;
}

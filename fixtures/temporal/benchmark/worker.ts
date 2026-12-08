import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { WorkerRole } from './worker-process.ts';

export type WorkerMessage =
  | { type: 'ready' }
  | { type: 'in-flight'; workflowId: string; attempt: number };

export async function startWorker({
  address,
  namespace,
  queue,
  role,
  bundle,
  onMessage,
  environment,
}: {
  address: string;
  namespace: string;
  queue: string;
  role: WorkerRole;
  bundle: string;
  onMessage?: (message: WorkerMessage) => void;
  environment?: NodeJS.ProcessEnv;
}) {
  const worker = fork(
    fileURLToPath(new URL('./worker-process.ts', import.meta.url)),
    [address, namespace, queue, role, bundle],
    { env: environment, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] },
  );
  const exited = once(worker, 'close');
  // The early-exit race owns the rejection until startup completes.
  const ready = once(worker, 'message', {
    signal: AbortSignal.timeout(20_000),
  });
  if (onMessage) worker.on('message', onMessage);
  try {
    const first = await Promise.race([
      ready,
      exited.then(([code, signal]) => {
        throw new Error(
          `Benchmark worker exited during startup: ${code ?? signal}`,
        );
      }),
    ]);
    assert.deepEqual(first[0], { type: 'ready' });
  } catch (error) {
    worker.kill('SIGKILL');
    await exited;
    throw error;
  }

  return {
    async stop(abrupt = false) {
      if (worker.exitCode === null && worker.signalCode === null) {
        if (abrupt) worker.kill('SIGKILL');
        else if (worker.connected) worker.send('shutdown');
      }
      const kill = setTimeout(() => worker.kill('SIGKILL'), 15_000);
      try {
        const status = await exited;
        assert.deepEqual(status, abrupt ? [null, 'SIGKILL'] : [0, null]);
      } finally {
        clearTimeout(kill);
      }
    },
  };
}

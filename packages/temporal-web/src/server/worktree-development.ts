import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, realpath, rmdir } from 'node:fs/promises';
import { createServer, createConnection } from 'node:net';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import type { WorkerOptions } from '@temporalio/worker';
import { startTemporalServer } from '../testing-server.js';
import type { TemporalServerOptions } from '../testing-server.js';
import { worktreeDevelopmentStateSchema } from '../worktree-development.js';
import type { WorktreeDevelopmentState } from '../worktree-development.js';

const execute = promisify(execFile);
type Running = Extract<WorktreeDevelopmentState, { state: 'running' }>;
const closed = { state: 'closed' } as const;
const maximumResponseBytes = 1024 * 1024;

export type WorktreeDevelopmentOptions = {
  worktree?: string;
  server?: Omit<TemporalServerOptions, 'seed'>;
  worker: Omit<WorkerOptions, 'connection' | 'namespace' | 'taskQueue'>;
  seed(context: {
    client: Client;
    namespace: string;
    taskQueue: string;
    signal: AbortSignal;
  }): Promise<Running['runs']>;
  signal?: AbortSignal;
};

async function resolveWorktree(directory = process.cwd()) {
  const { stdout } = await execute('git', [
    '-C',
    resolve(directory),
    'rev-parse',
    '--show-toplevel',
  ]);
  const worktree = await realpath(stdout.trimEnd());
  const identifier = createHash('sha256')
    .update(worktree)
    .digest('hex')
    .slice(0, 20);
  const controlDirectory = join(
    tmpdir(),
    `tt-${process.getuid?.() ?? 'local'}-${identifier}`,
  );
  return {
    namespace: `worktree-${identifier}`,
    controlDirectory,
    socket: join(controlDirectory, 'dev.sock'),
  };
}

function socketError(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

/** Read or stop the owner through the worktree's private control socket. */
export async function controlWorktreeDevelopment(
  action: 'status' | 'down',
  worktree?: string,
): Promise<WorktreeDevelopmentState> {
  const { socket } = await resolveWorktree(worktree);
  const connection = createConnection(socket);
  try {
    const body = await new Promise<string>((resolve, reject) => {
      let body = '';
      connection.setEncoding('utf8');
      connection.once('connect', () => connection.write(action + '\n'));
      connection.once('error', reject);
      connection.once('end', () => resolve(body));
      connection.setTimeout(30_000, () =>
        reject(new Error('The development owner did not respond.')),
      );
      connection.on('data', (chunk: string) => {
        body += chunk;
        if (Buffer.byteLength(body) > maximumResponseBytes)
          reject(
            new Error('The development owner returned an oversized response.'),
          );
      });
    });
    return worktreeDevelopmentStateSchema.parse(JSON.parse(body));
  } catch (error) {
    if (socketError(error, 'ENOENT')) return closed;
    throw error;
  } finally {
    connection.destroy();
  }
}

/** Start an owned embedded server, one SDK Worker, and an explicit seed scenario. */
export async function startWorktreeDevelopment(
  options: WorktreeDevelopmentOptions,
) {
  const { namespace, controlDirectory, socket } = await resolveWorktree(
    options.worktree,
  );
  const taskQueue = namespace;
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  // Exclusive directory ownership prevents simultaneous starts for the same worktree.
  await mkdir(controlDirectory, { mode: 0o700 });
  let temporalServer:
    Awaited<ReturnType<typeof startTemporalServer>> | undefined;
  let connection: Connection | undefined;
  let native:
    | Awaited<
        ReturnType<typeof import('@temporalio/worker').NativeConnection.connect>
      >
    | undefined;
  let worker:
    | Awaited<ReturnType<typeof import('@temporalio/worker').Worker.create>>
    | undefined;
  let workerRun: Promise<void> | undefined;
  let state: Running | undefined;
  let cleanup: Promise<void> | undefined;
  const clients = new Set<Socket>();
  const listener = createServer({ allowHalfOpen: true }, (client) => {
    clients.add(client);
    client.once('close', () => clients.delete(client));
    client.on('error', () => client.destroy());
    client.setTimeout(5_000, () => client.destroy());
    let request = '';
    client.setEncoding('utf8');
    client.on('data', (part: string) => {
      request += part;
      if (request.length > 7) return client.destroy();
      if (!request.endsWith('\n')) return;
      client.removeAllListeners('data');
      if (request === 'status\n') client.end(JSON.stringify(state ?? closed));
      else if (request === 'down\n') {
        client.setTimeout(0);
        void close(client).then(
          () => client.end(JSON.stringify(closed)),
          () => client.destroy(),
        );
      } else client.destroy();
    });
  });
  const done = Promise.withResolvers<void>();
  // A failed cleanup remains observable through close() and finished.
  void done.promise.catch(() => undefined);
  function close(controlClient?: Socket) {
    return (cleanup ??= (async () => {
      listener.close();
      for (const client of clients)
        if (client !== controlClient) client.destroy();
      try {
        if (worker?.getState() === 'RUNNING') worker.shutdown();
        try {
          await workerRun;
        } finally {
          try {
            await connection?.close();
          } finally {
            try {
              await native?.close();
            } finally {
              await temporalServer?.close();
            }
          }
        }
      } finally {
        await rmdir(controlDirectory);
      }
    })().then(done.resolve, (error: unknown) => {
      done.reject(error);
      throw error;
    }));
  }

  try {
    const { Worker, NativeConnection } = await import('@temporalio/worker');
    temporalServer = await startTemporalServer([namespace], options.server);
    const address = temporalServer.address;
    connection = await Connection.connect({ address });
    native = await NativeConnection.connect({ address });
    worker = await Worker.create({
      ...options.worker,
      connection: native,
      namespace,
      taskQueue,
    });
    workerRun = worker.run();
    const workerExited = workerRun.then(() => {
      throw new Error('Development Worker exited during seeding.');
    });
    const runs = await Promise.race([
      options.seed({
        client: new Client({ connection, namespace }),
        namespace,
        taskQueue,
        signal,
      }),
      workerExited,
    ]);
    signal.throwIfAborted();
    const ready = worktreeDevelopmentStateSchema.parse({
      state: 'running',
      address,
      namespace,
      taskQueue,
      runs,
    });
    if (ready.state !== 'running')
      throw new Error('Development readiness is invalid.');
    state = ready;
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(socket, () => {
        listener.off('error', reject);
        resolve();
      });
    });
    listener.on('error', () => {
      void close().catch(() => undefined);
    });
    void workerRun.then(
      () => {
        void close().catch(() => undefined);
      },
      () => {
        void close().catch(() => undefined);
      },
    );
    return {
      state,
      close: () => close(),
      finished: done.promise,
      [Symbol.asyncDispose]: () => close(),
    };
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}

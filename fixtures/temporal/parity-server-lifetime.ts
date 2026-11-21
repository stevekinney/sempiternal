import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { operatorEntry } from '../../tooling/temporal-server.ts';

export async function verifyShutdownAfterParentDeath(
  scratch: string,
  binary: string,
) {
  const temporaryDirectory = await mkdtemp(join(scratch, 'parent-death-'));
  // The intermediary owns the only writable end of stdin. It forwards the
  // server's output handles so the test can still observe them after it dies.
  const parent = spawn(
    process.execPath,
    [
      '-e',
      `const { spawn } = require('node:child_process');
      const server = spawn(process.execPath, [process.argv[1], 'server', 'start', '--native-executable', process.argv[2], '--port', '0', '--shutdown-on-stdin-close'], {
        stdio: ['pipe', process.stdout, process.stderr],
      });
      process.send(server.pid);`,
      operatorEntry,
      binary,
    ],
    {
      env: {
        ...process.env,
        TMPDIR: temporaryDirectory,
        TEMP: temporaryDirectory,
        TMP: temporaryDirectory,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  const serverOutput = parent.stdout;
  assert.ok(serverOutput);
  const output = createInterface({ input: serverOutput });
  let diagnostics = '';
  parent.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    diagnostics = (diagnostics + chunk).slice(-8192);
  });
  let serverProcessId: number | undefined;
  let serverClosed = false;
  try {
    const startup = AbortSignal.timeout(20_000);
    const identifying = once(parent, 'message', { signal: startup }).then(
      ([processId]) => {
        serverProcessId = z.int().positive().parse(processId);
      },
    );
    const [, readiness] = await Promise.all([
      identifying,
      once(output, 'line', { signal: startup }),
    ]);
    const { address } = z
      .object({
        address: z.string().regex(/^127\.0\.0\.1:[1-9][0-9]*$/),
      })
      .parse(JSON.parse(readiness[0]));
    const [databaseDirectory] = await readdir(temporaryDirectory);
    assert.match(databaseDirectory ?? '', /^temporal-local-/);

    const closing = once(parent, 'close', {
      signal: AbortSignal.timeout(20_000),
    });
    assert.equal(parent.kill('SIGKILL'), true);
    const [exitCode, signal] = await closing;
    assert.equal(exitCode, null);
    assert.equal(signal, 'SIGKILL');
    assert.deepEqual(await readdir(temporaryDirectory), []);
    serverClosed = true;

    const listener = createServer();
    const listening = once(listener, 'listening');
    listener.listen(Number(address.split(':')[1]), '127.0.0.1');
    try {
      await listening;
    } finally {
      if (listener.listening) listener.close();
    }
  } catch (failure) {
    if (!serverClosed && serverProcessId !== undefined) {
      try {
        process.kill(serverProcessId, 'SIGKILL');
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !('code' in error) ||
          error.code !== 'ESRCH'
        )
          throw new AggregateError(
            [failure, error],
            'Parent-death test cleanup failed',
          );
      }
    }
    throw new Error(
      `Toolkit Temporal parent-death test failed: ${diagnostics}`,
      { cause: failure },
    );
  } finally {
    output.close();
    if (parent.exitCode === null && parent.signalCode === null)
      parent.kill('SIGKILL');
  }
}

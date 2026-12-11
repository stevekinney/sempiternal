import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import { worktreeDevelopmentStateSchema } from 'sempiternal-web';
import {
  createLocalOperatorHost,
  createOperationExecutor,
  installHostOperations,
} from 'sempiternal-web/server';
import type { WorktreeDevelopmentOptions } from 'sempiternal-web/server';
import { operatorEntry } from '../../tooling/temporal-server.ts';

const exec = promisify(execFile);

export async function verifyWorktreeDevelopment(
  directory: string,
  serverExecutable: string,
  bundleCode: string,
) {
  const first = join(directory, 'dev-first');
  const second = join(directory, 'dev-second');
  const bundle = join(directory, 'development-workflow.js');
  const module = join(directory, 'development.mjs');
  await Promise.all([
    ...[first, second].map(async (path) => {
      await mkdir(path);
      await exec('git', ['init', '--initial-branch=development-fixture', path]);
    }),
    writeFile(bundle, bundleCode),
  ]);
  const configuration = {
    server: { serverExecutable },
    worker: { workflowBundle: { codePath: bundle } },
  };
  const seed: WorktreeDevelopmentOptions['seed'] = async ({
    client,
    taskQueue,
  }) => {
    const handle = await client.workflow.start('probeWorkflow', {
      workflowId: 'development-seed',
      taskQueue,
      args: ['seeded'],
    });
    await handle.query('probeState');
    return [
      { workflowId: handle.workflowId, runId: handle.firstExecutionRunId },
    ];
  };
  await writeFile(
    module,
    `export default { ...${JSON.stringify(configuration)}, seed: ${seed.toString()} };`,
  );
  const child = spawn(
    process.execPath,
    [operatorEntry, 'dev', 'up', '--worktree', first, '--module', module],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (part: string) => {
    diagnostics = (diagnostics + part).slice(-12000);
  });
  const stopped = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  const control = async (action: 'status' | 'down', worktree: string) => {
    const { stdout } = await exec(process.execPath, [
      operatorEntry,
      'dev',
      action,
      '--worktree',
      worktree,
    ]);
    return worktreeDevelopmentStateSchema.parse(JSON.parse(stdout));
  };

  try {
    const [ready] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(30_000) }),
      stopped.then(() => {
        throw new Error('dev up stopped before readiness\n' + diagnostics);
      }),
    ]);
    const firstState = worktreeDevelopmentStateSchema.parse(
      JSON.parse(String(ready)),
    );
    assert.equal(firstState.state, 'running');
    assert.deepEqual(await control('status', first), firstState);
    assert.deepEqual(await control('status', second), { state: 'closed' });

    await using host = createLocalOperatorHost({
      development: {
        fixture: { ...configuration, worktree: second, seed },
      },
    });
    const executor = createOperationExecutor(
      installHostOperations(host.handlers),
    );
    const scope = { connectionId: 'development', authorizationKey: 'fixture' };
    const call = async (id: string) => {
      const result = await executor.execute(id, { preset: 'fixture' }, scope, {
        principal: 'fixture',
        scope,
        authorize: () => 'allowed',
      });
      assert.equal(result.ok, true, JSON.stringify(result));
      return worktreeDevelopmentStateSchema.parse(result.data);
    };
    const secondState = await call('host.dev.up');
    assert.equal(secondState.state, 'running');
    assert.notEqual(firstState.address, secondState.address);
    assert.notEqual(firstState.namespace, secondState.namespace);
    assert.deepEqual(await call('host.dev.status'), secondState);

    const connection = await Connection.connect({
      address: firstState.address,
    });
    try {
      const [run] = firstState.runs;
      assert.ok(run);
      const client = new Client({
        connection,
        namespace: firstState.namespace,
      });
      assert.equal(
        await client.workflow
          .getHandle(run.workflowId, run.runId)
          .query('probeState'),
        'seeded',
      );
    } finally {
      await connection.close();
    }
    assert.deepEqual(await control('down', first), { state: 'closed' });
    assert.deepEqual(await stopped, [0, null]);
    assert.deepEqual(await call('host.dev.status'), secondState);
    assert.deepEqual(await call('host.dev.down'), { state: 'closed' });
    assert.deepEqual(await control('status', second), { state: 'closed' });
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await stopped;
    }
  }
}

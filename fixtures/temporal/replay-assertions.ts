import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { bundleWorkflowCode } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import { hostOperations, replayReportSchema } from 'temporal-web';
import type { EncodedHistory } from 'temporal-web';
import { replayHistories } from 'temporal-web/server/replay';
import {
  createLocalOperatorHost,
  createOperationExecutor,
  installHostOperations,
} from 'temporal-web/server';
import { operatorEntry } from '../../tooling/temporal-server.ts';

const execute = promisify(execFile);

export async function verifyReplayRunner(
  history: EncodedHistory,
  workflowBundle: WorkflowBundleWithSourceMap,
) {
  const report = await replayHistories(
    [
      {
        name: 'gap',
        history: {
          ...history,
          history: { events: history.history.events.slice(1) },
        },
      },
      {
        name: 'truncated after a valid prefix',
        history: {
          ...history,
          history: { events: history.history.events.slice(0, -1) },
        },
      },
      { name: 'encoded', history },
      { name: 'encoded again', history },
    ],
    { workflowBundle },
  );
  assert.deepEqual(
    replayReportSchema.parse(report).results.map((result) => result.status),
    ['invalid-history', 'invalid-history', 'passed', 'passed'],
  );

  await using host = createLocalOperatorHost({
    replays: {
      fixture: () =>
        replayHistories([{ name: 'encoded', history }], { workflowBundle }),
    },
  });
  const scope = { connectionId: 'fixture', authorizationKey: 'replay-test' };
  const result = await createOperationExecutor(
    installHostOperations(host.handlers),
  ).execute(
    hostOperations.historyReplay.descriptor.id,
    { preset: 'fixture' },
    scope,
    { principal: 'tester', scope, authorize: () => 'allowed' },
  );
  assert.ok(result.ok);
  assert.equal(
    replayReportSchema.parse(result.data).results[0]?.status,
    'passed',
  );

  const incompatible = await bundleWorkflowCode({
    workflowsPath: fileURLToPath(
      new URL('./replay-incompatible-workflow.ts', import.meta.url),
    ),
  });
  const directory = await mkdtemp(join(tmpdir(), 'temporal-replay-'));
  try {
    const histories = join(directory, 'history.json');
    const bundle = join(directory, 'workflow-bundle.js');
    await Promise.all([
      writeFile(histories, JSON.stringify(history), { mode: 0o600 }),
      writeFile(bundle, workflowBundle.code),
    ]);
    const args = [
      operatorEntry,
      'history',
      'replay',
      '--history',
      histories,
      '--bundle',
      bundle,
    ];
    const { stdout } = await execute(process.execPath, [
      operatorEntry,
      'history',
      'replay',
      '--history',
      directory,
      '--bundle',
      bundle,
    ]);
    assert.deepEqual(
      replayReportSchema
        .parse(JSON.parse(stdout))
        .results.map((result) => result.status),
      ['passed'],
    );

    await writeFile(bundle, incompatible.code);
    await assert.rejects(execute(process.execPath, args), (error: unknown) => {
      assert.ok(error instanceof Error && 'code' in error && 'stdout' in error);
      assert.equal(error.code, 1);
      assert.equal(typeof error.stdout, 'string');
      assert.deepEqual(
        replayReportSchema
          .parse(JSON.parse(error.stdout as string))
          .results.map((result) => result.status),
        ['nondeterministic'],
      );
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { bundleWorkflowCode } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import { hostOperations, replayReportSchema } from 'sempiternal-web';
import type { EncodedHistory, ReplayCorpus } from 'sempiternal-web';
import { replayCorpus, replayHistories } from 'sempiternal-web/server/replay';
import {
  createLocalOperatorHost,
  createOperationExecutor,
  installHostOperations,
} from 'sempiternal-web/server';
import { operatorEntry } from '../../tooling/temporal-server.ts';

const execute = promisify(execFile);

export async function verifyReplayRunner(
  history: EncodedHistory,
  workflowBundle: WorkflowBundleWithSourceMap,
  corpus: ReplayCorpus,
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
      fixture: () => replayCorpus(corpus, { workflowBundle }),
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
  const expectedRunIds = corpus.entries.map((entry) => {
    assert.equal(entry.state, 'captured');
    return entry.history.execution.runId;
  });
  const assertSuccessfulReplay = (data: unknown) => {
    const { results } = replayReportSchema.parse(data);
    assert.deepEqual(
      results.map((result) => {
        assert.equal(result.status, 'passed');
        return result.execution.runId;
      }),
      expectedRunIds,
    );
  };
  assertSuccessfulReplay(result.data);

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

    const corpusFile = join(directory, 'corpus.json');
    await writeFile(corpusFile, JSON.stringify(corpus), { mode: 0o600 });
    const corpusArgs = [
      operatorEntry,
      'history',
      'replay',
      '--bundle',
      bundle,
      '--corpus',
      corpusFile,
    ];
    const first = await execute(process.execPath, corpusArgs);
    const repeated = await execute(process.execPath, corpusArgs);
    assert.deepEqual(JSON.parse(first.stdout), JSON.parse(repeated.stdout));
    assertSuccessfulReplay(JSON.parse(first.stdout));
    await writeFile(bundle, incompatible.code);
    for (const replayArgs of [args, corpusArgs])
      await assert.rejects(
        execute(process.execPath, replayArgs),
        (error: unknown) => {
          assert.ok(
            error instanceof Error && 'code' in error && 'stdout' in error,
          );
          assert.equal(error.code, 1);
          assert.equal(typeof error.stdout, 'string');
          assert.deepEqual(
            replayReportSchema
              .parse(JSON.parse(error.stdout as string))
              .results.map((result) => result.status),
            replayArgs === corpusArgs
              ? expectedRunIds.map(() => 'nondeterministic')
              : ['nondeterministic'],
          );
          return true;
        },
      );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

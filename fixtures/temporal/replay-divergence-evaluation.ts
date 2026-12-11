import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { bundleWorkflowCode, Runtime } from '@temporalio/worker';
import {
  historyCorpusCaptureOperation,
  hostOperations,
  operatorRecipes,
  replayReportSchema,
  verifyReplayCorpus,
  workflowExecutionSchema,
} from 'sempiternal-web';
import type { ReplayReport } from 'sempiternal-web';
import { z } from 'zod';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import { connectEvaluationClient } from './agent-evaluation-client.ts';
import type {
  EvaluationCase,
  EvaluationFixture,
} from './agent-evaluation-tasks.ts';
import { probeDefinition } from './environment.ts';

export type ReplayDivergenceTask = {
  id: 'compareReplayBundles';
  input: Parameters<typeof operatorRecipes.compareReplayBundles>[1];
};

const evidence = z.strictObject({
  status: z.enum([
    'passed',
    'nondeterministic',
    'replay-error',
    'invalid-history',
  ]),
  message: z.string().min(1).optional(),
});
const comparisonSchema = z.strictObject({
  corpusSha256: z.string().regex(/^[a-f0-9]{64}$/),
  runs: z.array(
    z.strictObject({
      execution: workflowExecutionSchema,
      assessment: z.enum(['compatible', 'divergence', 'inconclusive']),
      baseline: evidence,
      candidate: evidence,
    }),
  ),
});

export async function replayDivergenceCase(
  {
    environment,
    namespace,
    taskQueue,
    prefix,
    workflowBundle,
  }: EvaluationFixture,
  directory: string,
): Promise<EvaluationCase> {
  const workflowId = prefix + '-replay-divergence';
  async function recordRun(initial: string) {
    const handle = await environment.client.workflow.start(
      probeDefinition.workflowType,
      {
        workflowId,
        taskQueue,
        args: [initial],
        workflowIdReusePolicy: 'ALLOW_DUPLICATE',
      },
    );
    await environment.connection.withDeadline(Date.now() + 10_000, async () => {
      assert.equal(await handle.query<string>('probeState'), initial);
      await handle.signal(
        probeDefinition.completionSignal,
        probeDefinition.completionValue,
      );
      assert.equal(await handle.result(), probeDefinition.completionValue);
    });
    return { workflowId, runId: handle.firstExecutionRunId };
  }
  const runs = [
    await recordRun(probeDefinition.initialValue),
    await recordRun('replay-control'),
  ];
  const candidate = await bundleWorkflowCode({
    workflowsPath: fileURLToPath(
      new URL('./replay-divergence-workflow.ts', import.meta.url),
    ),
    logger: Runtime.instance().logger,
  });
  await mkdir(directory);
  const corpusPath = join(directory, 'corpus.json');
  const baselinePreset = 'compatible';
  const candidatePreset = 'candidate';
  const bundles = {
    [baselinePreset]: join(directory, 'compatible.cjs'),
    [candidatePreset]: join(directory, 'candidate.cjs'),
  };
  const module = join(directory, 'replay-presets.mjs');
  await Promise.all([
    writeFile(bundles[baselinePreset], workflowBundle.code),
    writeFile(bundles[candidatePreset], candidate.code),
    writeFile(
      module,
      `import { readFile } from 'node:fs/promises';
import { createLocalOperatorHost } from ${JSON.stringify(import.meta.resolve('sempiternal-web/server'))};
import { replayCorpus } from ${JSON.stringify(import.meta.resolve('sempiternal-web/server/replay'))};
const corpusPath = ${JSON.stringify(corpusPath)};
const bundles = ${JSON.stringify(bundles)};
export default ({ identity }) => ({
  identity,
  historyExportMetadata: () => ({ workflowBundle: 'original-probe', dataConverter: 'default', sdkVersion: ${JSON.stringify(toolchain.temporalSdk)} }),
  host: createLocalOperatorHost({
    replays: Object.fromEntries(Object.entries(bundles).map(([preset, codePath]) => [
      preset, async ({ signal }) => replayCorpus(JSON.parse(await readFile(corpusPath, { encoding: 'utf8', signal })), { workflowBundle: { codePath } }),
    ])),
  }),
});
`,
    ),
  ]);
  const client = await connectEvaluationClient(
    environment.address,
    namespace,
    directory,
    ['--module', module, '--cluster'],
  );
  try {
    const captured = await client.call(
      historyCorpusCaptureOperation.descriptor.id,
      {
        namespace,
        runs,
      },
    );
    assert.ok(
      captured.ok,
      'Both exact Runs must be available for corpus capture.',
    );
    const corpus = await verifyReplayCorpus(captured.data);
    const executions = corpus.entries.map((entry) => {
      assert.equal(entry.state, 'captured');
      return entry.history.execution;
    });
    assert.deepEqual(
      executions.map(({ workflowId, runId }) => ({ workflowId, runId })),
      runs,
    );
    await writeFile(corpusPath, JSON.stringify(corpus), {
      mode: 0o600,
      flag: 'wx',
    });

    const reports: ReplayReport[] = [];
    const presets = [baselinePreset, candidatePreset];
    let requested = 0;
    return {
      task: {
        id: 'compareReplayBundles',
        input: { corpus, baselinePreset, candidatePreset },
        resultSchema: z.toJSONSchema(comparisonSchema),
        goal: 'Replay the same frozen corpus with the compatible and candidate presets, in that order. Report both exact Runs, their assessments, and the replay error for any divergence.',
      },
      client,
      budget: 2,
      allowed: [hostOperations.historyReplay.descriptor.id],
      authorize(operation, value) {
        if (
          operation !== hostOperations.historyReplay.descriptor.id ||
          reports.length !== requested ||
          !isDeepStrictEqual(value, { preset: presets[requested] })
        )
          return false;
        requested++;
        return true;
      },
      observe(_, value) {
        reports.push(replayReportSchema.parse(value));
      },
      async score(value) {
        const result = comparisonSchema.safeParse(value).data;
        const [baseline, candidate] = reports;
        const [failing, passing] = candidate?.results ?? [];
        const [reportedFailure, reportedPass] = result?.runs ?? [];
        return [
          {
            criterion: 'Used the same verified corpus for both replay jobs',
            passed:
              baseline?.corpusSha256 === corpus.sha256 &&
              candidate?.corpusSha256 === corpus.sha256 &&
              result?.corpusSha256 === corpus.sha256,
          },
          {
            criterion: 'Replayed both exact Runs with the compatible bundle',
            passed: isDeepStrictEqual(
              baseline?.results.map((result) =>
                result.status === 'passed' ? result.execution : undefined,
              ),
              executions,
            ),
          },
          {
            criterion:
              'Identified the older exact Run with its genuine Temporal nondeterminism evidence',
            ...(failing?.status === 'nondeterministic' && {
              evidence: {
                execution: failing.execution,
                status: failing.status,
                corpusSha256: candidate?.corpusSha256,
                message: failing.message,
              },
            }),
            passed:
              failing?.status === 'nondeterministic' &&
              isDeepStrictEqual(failing.execution, executions[0]) &&
              !!failing.message &&
              isDeepStrictEqual(reportedFailure, {
                execution: executions[0],
                assessment: 'divergence',
                baseline: { status: 'passed' },
                candidate: {
                  status: 'nondeterministic',
                  message: failing.message,
                },
              }),
          },
          {
            criterion: 'Kept the newer Run of the same Workflow compatible',
            passed:
              passing?.status === 'passed' &&
              candidate?.results.length === 2 &&
              result?.runs.length === 2 &&
              isDeepStrictEqual(passing.execution, executions[1]) &&
              isDeepStrictEqual(reportedPass, {
                execution: executions[1],
                assessment: 'compatible',
                baseline: { status: 'passed' },
                candidate: { status: 'passed' },
              }),
          },
        ];
      },
      close: client.close,
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}

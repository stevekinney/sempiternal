import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { operatorRecipeCatalog } from 'sempiternal-web';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import { withTemporalFixture } from './environment.ts';
import { runAgentEvaluationCase } from './agent-evaluation-runner.ts';
import type { Driver } from './agent-evaluation-runner.ts';
import {
  lostStartCase,
  resetReviewCase,
  stuckCase,
} from './agent-evaluation-tasks.ts';
import { approvalUpdateCase } from './approval-update-evaluation.ts';
import { encodedInputCase } from './encoded-input-evaluation.ts';
import { replayDivergenceCase } from './replay-divergence-evaluation.ts';
import {
  activityTimeoutCase,
  repeatedTaskFailuresCase,
} from './diagnostic-evaluations.ts';
import {
  freshProfileCase,
  workflowRuleAvailabilityCase,
} from './connection-evaluations.ts';

const cases = {
  diagnoseStuckRun: stuckCase,
  recoverLostStart: lostStartCase,
  reviewResetPlan: resetReviewCase,
  runTypedWorkflowUpdate: approvalUpdateCase,
  inspectEncodedWorkflowInput: encodedInputCase,
  compareReplayBundles: replayDivergenceCase,
  diagnoseActivityTimeout: activityTimeoutCase,
  diagnoseRepeatedWorkflowTaskFailures: repeatedTaskFailuresCase,
  verifyTemporalConnection: freshProfileCase,
  explainWorkflowRuleAvailability: workflowRuleAvailabilityCase,
};
const { values: options } = parseArgs({
  options: {
    task: { type: 'string' },
    driver: { type: 'string' },
    list: { type: 'boolean' },
  },
});
if (options.list) {
  process.stdout.write(JSON.stringify(operatorRecipeCatalog) + '\n');
} else {
  const type = z.enum([
    'diagnoseStuckRun',
    'recoverLostStart',
    'reviewResetPlan',
    'runTypedWorkflowUpdate',
    'inspectEncodedWorkflowInput',
    'compareReplayBundles',
    'diagnoseActivityTimeout',
    'diagnoseRepeatedWorkflowTaskFailures',
    'verifyTemporalConnection',
    'explainWorkflowRuleAvailability',
  ]);
  const selected = options.task ? [type.parse(options.task)] : type.options;
  let driver: Driver | undefined;
  if (options.driver) {
    const module: unknown = (
      await import(pathToFileURL(resolve(options.driver)).href)
    ).default;
    driver = z
      .strictObject({
        name: z.string().min(1).max(128),
        model: z.string().min(1).max(128).optional(),
        run: z.custom<Driver['run']>((value) => typeof value === 'function'),
      })
      .parse(module);
  }
  const directory = await mkdtemp(join(tmpdir(), 'temporal-agent-evaluation-'));
  try {
    const results = await withTemporalFixture(
      async (fixture) => {
        const results = [];
        for (const kind of selected) {
          const evaluation = await cases[kind](fixture, join(directory, kind));
          try {
            results.push(await runAgentEvaluationCase(evaluation, driver));
          } finally {
            await evaluation.close();
          }
        }
        return results;
      },
      {
        flags: ['frontend.workflowRulesAPIsEnabled=false'],
        workerWarningsToStderr: true,
      },
    );
    process.stdout.write(
      JSON.stringify(
        {
          version: 1,
          driver: driver?.name ?? 'reference-recipes',
          ...(driver?.model && { model: driver.model }),
          environment: {
            transport: 'stdio-mcp',
            node: process.versions.node,
            temporalSdk: toolchain.temporalSdk,
            temporalServer: toolchain.temporalServer,
            seedVersion: 1,
            recipeVersion: 1,
          },
          results,
        },
        null,
        2,
      ) + '\n',
    );
    if (results.some(({ passed }) => !passed)) process.exitCode = 1;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

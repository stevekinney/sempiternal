import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withTemporalFixture, until } from './environment.ts';
import {
  persistentFixturePath,
  verifySavedManifest,
  writeManifest,
} from './manifest.ts';
import type { FixtureProfile } from './manifest.ts';
import { verifyOperationalDomains } from './operational-assertions.ts';
import { verifyStress } from './stress.ts';
import { verifyWorkflowLifecycle } from './workflow-lifecycle.ts';
import { verifyWorkflowOperations } from './workflow-assertions.ts';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };

const {
  positionals: [command],
  values,
} = parseArgs({
  allowPositionals: true,
  options: { profile: { type: 'string' }, manifest: { type: 'string' } },
});
function isProfile(input: string): input is FixtureProfile {
  return ['smoke', 'standard', 'preview', 'stress'].includes(input);
}

if (command === 'verify') {
  if (!values.manifest)
    throw new Error('Pass --manifest with an owned fixture manifest');
  await verifySavedManifest(values.manifest);
} else if (command === 'seed' || command === 'test') {
  const profile = values.profile ?? (command === 'seed' ? 'smoke' : 'standard');
  if (!isProfile(profile)) throw new Error('Invalid fixture profile');
  const directory =
    command === 'seed' ? await persistentFixturePath() : undefined;
  const result = await withTemporalFixture(
    async ({
      environment,
      namespace,
      handlerNamespace,
      prefix,
      taskQueue,
      probe,
      workflowBundle,
    }) => {
      const service = environment.connection.workflowService;
      assert.equal(
        (await service.getSystemInfo({})).serverVersion,
        toolchain.temporalServer,
      );
      const history = await service.getWorkflowExecutionHistory({
        namespace,
        execution: probe,
        maximumPageSize: 1,
      });
      assert.equal(history.history?.events?.[0]?.eventId?.toString(), '1');
      await until(
        'probe Visibility indexing',
        (signal) =>
          environment.connection.withAbortSignal(signal, () =>
            service.listWorkflowExecutions({
              namespace,
              query: `WorkflowId = "${probe.workflowId}"`,
              pageSize: 1,
            }),
          ),
        (page) =>
          page.executions?.some(
            (entry) => entry.execution?.runId === probe.runId,
          ) ?? false,
      );
      const observations = {
        visibilityIndexed: true,
        probeFirstEventId: history.history?.events?.[0]?.eventId?.toString(),
        workflow:
          profile === 'smoke' || profile === 'standard'
            ? await verifyWorkflowOperations(
                environment.client,
                namespace,
                taskQueue,
                prefix,
                workflowBundle,
              )
            : undefined,
        lifecycle:
          profile === 'standard'
            ? await verifyWorkflowLifecycle({
                environment,
                namespace,
                taskQueue,
                prefix,
                workflowBundle,
              })
            : undefined,
        operational:
          profile === 'standard' || profile === 'preview'
            ? await verifyOperationalDomains({
                environment,
                namespace,
                handlerNamespace,
                taskQueue,
                prefix,
                preview: profile === 'preview',
                workflowBundle,
              })
            : undefined,
        stress:
          profile === 'stress'
            ? await verifyStress(
                environment.client,
                namespace,
                taskQueue,
                prefix,
              )
            : undefined,
      };
      return {
        profile,
        ownership: { prefix, namespace, handlerNamespace, taskQueue },
        probe,
        observations,
      };
    },
    {
      database: directory ? join(directory, 'temporal.sqlite') : undefined,
      flags: toolchain.featureFlags[profile],
    },
  );
  console.log(
    directory
      ? await writeManifest(directory, result)
      : JSON.stringify({ version: 1, toolchain, ...result }, null, 2),
  );
} else {
  throw new Error('Choose seed, verify, or test');
}

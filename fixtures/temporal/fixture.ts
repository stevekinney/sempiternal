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
import { verifyActivities } from './activity-assertions.ts';
import { verifyApproval } from './approval-assertions.ts';
import { verifyExternalStorage } from './external-storage-assertions.ts';
import { verifyOperationalDomains } from './operational-assertions.ts';
import { verifyStress } from './stress.ts';
import { verifyTaskIssues } from './task-issue-assertions.ts';
import { verifyVisibilitySearch } from './visibility-assertions.ts';
import { verifyWorkflowLifecycle } from './workflow-lifecycle.ts';
import { verifyWorkflowOperations } from './workflow-assertions.ts';
import { verifyWorkflowStreams } from './workflow-stream-assertions.ts';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };

const {
  positionals: [command],
  values,
} = parseArgs({
  allowPositionals: true,
  options: {
    profile: { type: 'string' },
    manifest: { type: 'string' },
    scenario: { type: 'string' },
  },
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
  const scenario = values.scenario;
  const operationalScenario =
    scenario === 'workflow-rules' ||
    scenario === 'versioning' ||
    scenario === 'worker-lifecycle' ||
    scenario === 'nexus' ||
    scenario === 'taskqueue-fairness' ||
    scenario === 'batch' ||
    scenario === 'schedules'
      ? scenario
      : undefined;
  if (
    scenario &&
    !(
      [
        'activities',
        'workflow-rules',
        'taskqueue-fairness',
        'nexus',
        'batch',
        'schedules',
        'workflow-lifecycle',
      ].includes(scenario) && ['standard', 'preview'].includes(profile)
    ) &&
    !(
      [
        'approval',
        'external-storage',
        'task-issues',
        'visibility',
        'workflow-streams',
        'versioning',
        'worker-lifecycle',
      ].includes(scenario) && profile === 'standard'
    )
  ) {
    throw new Error(
      'Supported scenario filters are activities, batch, schedules, workflow-lifecycle, workflow-rules, nexus, and taskqueue-fairness (standard or preview), and approval, external-storage, task-issues, visibility, workflow-streams, versioning, and worker-lifecycle (standard)',
    );
  }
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
          !scenario && (profile === 'smoke' || profile === 'standard')
            ? await verifyWorkflowOperations(
                environment.client,
                namespace,
                taskQueue,
                prefix,
                workflowBundle,
              )
            : undefined,
        lifecycle:
          (!scenario || scenario === 'workflow-lifecycle') &&
          (profile === 'standard' || profile === 'preview')
            ? await verifyWorkflowLifecycle({
                environment,
                namespace,
                secondNamespace: handlerNamespace,
                pauseEnabled: profile === 'standard',
                taskQueue,
                prefix,
                workflowBundle,
              })
            : undefined,
        externalStorage:
          (!scenario || scenario === 'external-storage') &&
          profile === 'standard'
            ? await verifyExternalStorage(environment.client, namespace, prefix)
            : undefined,
        visibility:
          (!scenario || scenario === 'visibility') && profile === 'standard'
            ? await verifyVisibilitySearch(
                environment.client,
                namespace,
                prefix,
              )
            : undefined,
        workflowStreams:
          (!scenario || scenario === 'workflow-streams') &&
          profile === 'standard'
            ? await verifyWorkflowStreams(
                environment,
                workflowBundle,
                namespace,
                prefix,
              )
            : undefined,
        approval:
          (!scenario || scenario === 'approval') &&
          (profile === 'standard' || profile === 'smoke')
            ? await verifyApproval({
                environment,
                namespace,
                prefix,
                workflowBundle,
              })
            : undefined,
        operational:
          (!scenario || operationalScenario) &&
          (profile === 'standard' || profile === 'preview')
            ? await verifyOperationalDomains({
                environment,
                namespace,
                handlerNamespace,
                taskQueue,
                prefix,
                probe,
                preview: profile === 'preview',
                scenario: operationalScenario,
                workflowBundle,
              })
            : undefined,
        activities:
          (!scenario || scenario === 'activities') &&
          (profile === 'standard' || profile === 'preview')
            ? await verifyActivities({
                environment,
                namespace,
                prefix,
                taskQueue,
                workflowBundle,
                standaloneOperatorsEnabled: profile === 'standard',
              })
            : undefined,
        taskIssues:
          (!scenario || scenario === 'task-issues') && profile === 'standard'
            ? await verifyTaskIssues({
                environment,
                namespace,
                prefix,
                taskQueue,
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

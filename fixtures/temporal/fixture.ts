import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withTemporalFixture } from './environment.ts';
import {
  createFixtureManifest,
  expectedProbe,
  fixtureProfileSchema,
  persistentFixturePath,
  verifyFixtureProbe,
  verifySavedManifest,
  writeManifest,
} from './manifest.ts';
import { verifyActivities } from './activity-assertions.ts';
import { verifyHeldUpdate } from './held-update-assertions.ts';
import { verifyApprovalRequests } from './approval-request-assertions.ts';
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
if (command === 'verify') {
  if (!values.manifest)
    throw new Error('Pass --manifest with an owned fixture manifest');
  console.log(
    JSON.stringify(await verifySavedManifest(values.manifest), null, 2),
  );
} else if (command === 'seed' || command === 'test') {
  const profile = fixtureProfileSchema.parse(
    values.profile ?? (command === 'seed' ? 'smoke' : 'standard'),
  );
  const scenario = values.scenario;
  const operationalScenario =
    scenario === 'workflow-rules' ||
    scenario === 'versioning' ||
    scenario === 'worker-lifecycle' ||
    scenario === 'nexus' ||
    scenario === 'taskqueue-fairness' ||
    scenario === 'namespace-administration' ||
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
        'namespace-administration',
        'nexus',
        'batch',
        'schedules',
        'workflow-lifecycle',
      ].includes(scenario) && ['standard', 'preview'].includes(profile)
    ) &&
    !(
      [
        'approval',
        'held-update',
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
      'Supported scenario filters are activities, batch, schedules, workflow-lifecycle, workflow-rules, nexus, taskqueue-fairness, and namespace-administration (standard or preview), and approval, held-update, external-storage, task-issues, visibility, workflow-streams, versioning, and worker-lifecycle (standard)',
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
      const ownership = { prefix, namespace, handlerNamespace, taskQueue };
      const probeObservation = await verifyFixtureProbe(
        environment,
        ownership,
        probe,
        expectedProbe,
      );
      const observations = {
        probe: probeObservation,
        workflow:
          !scenario && (profile === 'smoke' || profile === 'standard')
            ? await verifyWorkflowOperations(
                environment.client,
                namespace,
                taskQueue,
                prefix,
                workflowBundle,
                probe,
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
        heldUpdate:
          (!scenario || scenario === 'held-update') &&
          (profile === 'standard' || profile === 'smoke')
            ? await verifyHeldUpdate({
                environment,
                namespace,
                prefix,
                workflowBundle,
              })
            : undefined,
        approvalRequests:
          (!scenario || scenario === 'approval') &&
          (profile === 'standard' || profile === 'smoke')
            ? await verifyApprovalRequests({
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
      return createFixtureManifest({
        profile,
        scenario,
        ownership,
        probe,
        observations,
      });
    },
    {
      database: directory ? join(directory, 'temporal.sqlite') : undefined,
      flags: toolchain.featureFlags[profile],
    },
  );
  console.log(
    directory
      ? await writeManifest(directory, result)
      : JSON.stringify(result, null, 2),
  );
} else {
  throw new Error('Choose seed, verify, or test');
}

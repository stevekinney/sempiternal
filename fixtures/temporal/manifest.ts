import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultPayloadConverter } from '@temporalio/common';
import proto from '@temporalio/proto';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { z } from 'zod';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import { probeDefinition, startTemporalServer, until } from './environment.ts';

const ownedRoot = fileURLToPath(
  new URL('../../.toolkit/fixtures/', import.meta.url),
);
export const fixtureProfileSchema = z.enum([
  'smoke',
  'standard',
  'preview',
  'stress',
]);
const probe = z.strictObject({
  workflowId: z.string().min(1),
  runId: z.uuid(),
});
const expectations = z.strictObject({
  workflowStatus: z.literal('COMPLETED'),
  firstEventId: z.string().regex(/^[1-9][0-9]*$/),
  result: z.string(),
});
const manifestSchema = z.strictObject({
  version: z.literal(2),
  toolchain: z
    .object({
      temporalServer: z.string(),
      temporalSdk: z.string(),
      temporalProto: z.string(),
      temporalSdkCommit: z.string(),
      temporalCoreCommit: z.string(),
    })
    .passthrough(),
  profile: fixtureProfileSchema,
  scenario: z.string().optional(),
  featureFlags: z.array(z.string()),
  ownership: z.strictObject({
    prefix: z.string().regex(/^toolkit-[a-f0-9-]+$/),
    namespace: z.string(),
    handlerNamespace: z.string(),
    taskQueue: z.string(),
  }),
  probe,
  probeDefinition: z.strictObject({
    workflowType: z.literal(probeDefinition.workflowType),
    initialValue: z.literal(probeDefinition.initialValue),
    timeoutSeconds: z.literal(probeDefinition.timeoutSeconds),
    completionSignal: z.literal(probeDefinition.completionSignal),
    completionValue: z.literal(probeDefinition.completionValue),
  }),
  expectedProbe: expectations,
  observations: z.record(z.string(), z.unknown()),
});
type FixtureManifest = z.infer<typeof manifestSchema>;

const { EventType, HistoryEventFilterType, WorkflowExecutionStatus } =
  proto.temporal.api.enums.v1;
export const expectedProbe = {
  workflowStatus: 'COMPLETED',
  firstEventId: '1',
  result: probeDefinition.completionValue,
} as const satisfies FixtureManifest['expectedProbe'];

export function createFixtureManifest(
  fixture: Pick<
    FixtureManifest,
    'profile' | 'scenario' | 'ownership' | 'probe' | 'observations'
  >,
): FixtureManifest {
  return {
    version: 2,
    toolchain,
    ...fixture,
    featureFlags: toolchain.featureFlags[fixture.profile],
    probeDefinition,
    expectedProbe,
  };
}

export async function verifyFixtureProbe(
  { connection }: TestWorkflowEnvironment,
  ownership: FixtureManifest['ownership'],
  execution: FixtureManifest['probe'],
  expected: FixtureManifest['expectedProbe'],
) {
  const { namespace, taskQueue } = ownership;
  const service = connection.workflowService;
  const status = WorkflowExecutionStatus.WORKFLOW_EXECUTION_STATUS_COMPLETED;
  const [system, description, firstPage, closePage] =
    await connection.withDeadline(Date.now() + 10_000, () =>
      Promise.all([
        service.getSystemInfo({}),
        service.describeWorkflowExecution({ namespace, execution }),
        service.getWorkflowExecutionHistory({
          namespace,
          execution,
          maximumPageSize: 1,
        }),
        service.getWorkflowExecutionHistory({
          namespace,
          execution,
          historyEventFilterType:
            HistoryEventFilterType.HISTORY_EVENT_FILTER_TYPE_CLOSE_EVENT,
        }),
      ]),
    );
  assert.equal(system.serverVersion, toolchain.temporalServer);
  const described = description.workflowExecutionInfo;
  assert.equal(described?.execution?.workflowId, execution.workflowId);
  assert.equal(described?.execution?.runId, execution.runId);
  assert.equal(described?.status, status);
  const first = firstPage.history?.events?.[0];
  assert.equal(
    first?.eventId?.toString(),
    expected.firstEventId,
    'Probe first History event ID',
  );
  assert.equal(
    first?.eventType,
    EventType.EVENT_TYPE_WORKFLOW_EXECUTION_STARTED,
  );
  const start = first.workflowExecutionStartedEventAttributes;
  assert.equal(start?.workflowType?.name, probeDefinition.workflowType);
  assert.equal(start?.taskQueue?.name, taskQueue);
  assert.equal(
    start?.workflowExecutionTimeout?.seconds?.toString(),
    String(probeDefinition.timeoutSeconds),
  );
  const input = start?.input?.payloads?.[0];
  assert.ok(input, 'Probe input is missing from History');
  assert.equal(
    defaultPayloadConverter.fromPayload(input),
    probeDefinition.initialValue,
  );

  const closeEvent = closePage.history?.events?.[0];
  assert.equal(
    closeEvent?.eventType,
    EventType.EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED,
  );
  const result =
    closeEvent.workflowExecutionCompletedEventAttributes?.result?.payloads?.[0];
  assert.ok(result, 'Probe result is missing from History');
  assert.equal(
    defaultPayloadConverter.fromPayload(result),
    expected.result,
    'Probe result',
  );

  await until(
    'completed probe Visibility indexing',
    (signal) =>
      connection.withAbortSignal(signal, () =>
        service.listWorkflowExecutions({
          namespace,
          query: `WorkflowId = "${execution.workflowId}"`,
          pageSize: 1,
        }),
      ),
    (page) =>
      page.executions.some(
        (entry) =>
          entry.execution?.runId === execution.runId && entry.status === status,
      ),
  );
  return {
    exactRunStatus: expected.workflowStatus,
    firstEventId: first.eventId?.toString(),
    closeEventId: closeEvent.eventId?.toString(),
    visibilityIndexed: true,
  };
}

export async function persistentFixturePath() {
  await mkdir(ownedRoot, { recursive: true, mode: 0o700 });
  return mkdtemp(join(ownedRoot, 'seed-'));
}

export async function writeManifest(
  directory: string,
  manifest: FixtureManifest,
) {
  const path = join(directory, 'manifest.json');
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
  return path;
}

export async function verifySavedManifest(input: string) {
  const { dirname, basename, isAbsolute, relative, resolve } =
    await import('node:path');
  const { realpath, stat } = await import('node:fs/promises');
  const path = await realpath(resolve(input));
  const location = relative(await realpath(ownedRoot), path);
  assert.ok(
    !isAbsolute(location) &&
      !location.startsWith('..') &&
      /^seed-[^/]+\/manifest\.json$/.test(location),
    'Manifest must be in an owned fixture directory',
  );
  const database = await realpath(join(dirname(path), 'temporal.sqlite'));
  assert.equal(
    dirname(database),
    dirname(path),
    'Fixture database escaped the owned directory',
  );
  assert.equal(basename(database), 'temporal.sqlite');
  assert.ok((await stat(database)).isFile());

  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(path, 'utf8')),
  );
  for (const key of [
    'temporalServer',
    'temporalSdk',
    'temporalProto',
    'temporalSdkCommit',
    'temporalCoreCommit',
  ] as const) {
    assert.equal(manifest.toolchain[key], toolchain[key], `Fixture ${key}`);
  }
  assert.deepEqual(
    manifest.featureFlags,
    toolchain.featureFlags[manifest.profile],
  );
  const { prefix, namespace, handlerNamespace, taskQueue } = manifest.ownership;
  assert.equal(namespace, prefix);
  assert.equal(handlerNamespace, `${prefix}-nexus`);
  assert.equal(taskQueue, `${prefix}-workflow`);
  assert.equal(manifest.probe.workflowId, `${prefix}-probe`);
  await using server = await startTemporalServer(
    [namespace, handlerNamespace],
    {
      database,
      flags: manifest.featureFlags,
    },
  );
  const environment = await TestWorkflowEnvironment.createFromExistingServer({
    address: server.address,
    namespace,
  });
  try {
    const observation = await verifyFixtureProbe(
      environment,
      manifest.ownership,
      manifest.probe,
      manifest.expectedProbe,
    );
    return { profile: manifest.profile, probe: manifest.probe, observation };
  } finally {
    await environment.teardown();
  }
}

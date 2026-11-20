import {
  inspectBatchExecution,
  inspectSystemInformation,
} from '../src/administration-information.js';
import {
  encodeHistoryEvent,
  inspectHistoryEvent,
  inspectHistoryEventDetails,
} from '../src/history-events.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activityOperations,
  nexusOperations,
  workflowOperations,
  inspectTaskQueueSection,
  inspectVersioningOverride,
  type WireRecord,
  type WorkflowExecution,
} from '../src/index.js';
import {
  inspectDeploymentVersionDescription,
  inspectTaskQueuePartitions,
} from '../src/task-queue.js';
import { inspectVisibilityCount } from '../src/visibility.js';
import { updateResult } from '../src/server/workflow-information.js';
import { inspectNexusEndpoint } from '../src/nexus-endpoint.js';
import { inspectScheduleDescription } from '../src/schedule-information.js';
import {
  inspectActivityInformation,
  inspectNexusInformation,
  inspectWorkflowStatus,
} from '../src/execution-information.js';

test('versioning overrides distinguish absent, retained, exact and malformed targets', () => {
  assert.deepEqual(inspectVersioningOverride(), { type: 'none' });
  assert.deepEqual(inspectVersioningOverride({ pinned: {} }), {
    type: 'existing-pin',
    behavior: 0,
  });
  const version = { deploymentName: 'deployment', buildId: 'build' };
  assert.deepEqual(inspectVersioningOverride({ pinned: { version } }), {
    type: 'pinned',
    version: { deployment: 'deployment', buildId: 'build' },
    behavior: 0,
  });
  assert.deepEqual(
    inspectVersioningOverride({
      oneTime: { targetDeploymentVersion: version },
    }),
    {
      type: 'one-time',
      version: { deployment: 'deployment', buildId: 'build' },
    },
  );
  assert.deepEqual(inspectVersioningOverride({ autoUpgrade: true }), {
    type: 'auto-upgrade',
  });
  assert.throws(() => inspectVersioningOverride({ oneTime: {} }));
  assert.throws(() => inspectVersioningOverride({ autoUpgrade: false }));
  assert.throws(() =>
    inspectVersioningOverride({ pinned: {}, autoUpgrade: false }),
  );
  assert.deepEqual(inspectVersioningOverride({ behavior: 1 }), {
    type: 'unknown',
    observation: { behavior: 1 },
  });
});

test('task queue sections distinguish protobuf zero, missing reports and unversioned ramp targets', () => {
  assert.deepEqual(inspectTaskQueueSection('pollers', {}), {
    section: 'pollers',
    pollers: [],
  });
  assert.deepEqual(inspectTaskQueueSection('statistics', {}), {
    section: 'statistics',
    state: 'unreported',
    byPriority: {},
  });
  assert.deepEqual(inspectTaskQueueSection('statistics', { stats: {} }), {
    section: 'statistics',
    state: 'reported',
    statistics: {
      approximateBacklogCount: '0',
      tasksAddRate: 0,
      tasksDispatchRate: 0,
      rateLimitingActive: false,
      approximateBacklogAge: undefined,
      observation: {},
    },
    byPriority: {},
  });
  assert.deepEqual(inspectTaskQueueSection('routing', {}), {
    section: 'routing',
    current: { type: 'unversioned' },
    ramp: { type: 'inactive' },
  });
  const routing = inspectTaskQueueSection('routing', {
    versioningInfo: {
      currentDeploymentVersion: {
        deploymentName: 'deployment',
        buildId: 'build',
      },
      rampingVersionPercentage: 25,
    },
  });
  assert.deepEqual(routing.ramp, {
    type: 'active',
    target: { type: 'unversioned' },
    percentage: 25,
  });
  assert.throws(() =>
    inspectTaskQueueSection('routing', {
      versioningInfo: { rampingVersionPercentage: 101 },
    }),
  );
  const configuration = inspectTaskQueueSection('configuration', {
    config: { queueRateLimit: { rateLimit: {} } },
    effectiveRateLimit: { rateLimitSource: 1 },
  });
  assert.ok(configuration.state === 'reported');
  assert.deepEqual(configuration.configuration.queueRateLimit, {
    mode: 'limited',
    requestsPerSecond: 0,
    metadata: undefined,
  });
});

test('visibility counts keep exact group counts and normalize absent repeated fields', () => {
  assert.deepEqual(inspectVisibilityCount({}), {
    count: '0',
    groups: [],
    observation: {},
  });
  const groupValues = [{ data: 'Zm9v' }];
  const raw = {
    count: '9223372036854775807',
    groups: [{ count: '9223372036854775807', groupValues }],
  };
  assert.deepEqual(inspectVisibilityCount(raw), {
    count: raw.count,
    groups: raw.groups,
    observation: raw,
  });
  assert.throws(() => inspectVisibilityCount({ groups: [false] }));
});

test('Workflow start and signal-with-start require the start disposition', () => {
  const workflow = {
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'default',
      workflowId: 'workflow',
      runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
    },
    outcome: 'accepted',
    observation: {},
  };
  assert.equal(
    workflowOperations.start.output.safeParse(workflow).success,
    false,
  );
  assert.equal(
    workflowOperations.start.output.safeParse({
      ...workflow,
      disposition: 'reused',
    }).success,
    true,
  );
  assert.equal(
    workflowOperations.signalWithStart.output.safeParse({
      ...workflow,
      disposition: 'signaled-existing',
    }).success,
    true,
  );
  assert.equal(
    workflowOperations.signalWithStart.output.safeParse({
      ...workflow,
      disposition: 'reused',
    }).success,
    false,
  );
});

test('standalone polls enforce pending and completed outcome contracts', () => {
  const runId = 'b91ad70f-713d-4bee-ad3b-d2c746176f43';
  const activity = activityOperations.result.output;
  const nexus = nexusOperations.result.output;
  const outcome = { type: 'success', payloads: [{ data: 'Zm9v' }] };
  assert.ok(activity.safeParse({ state: 'pending', runId }).success);
  assert.ok(nexus.safeParse({ state: 'pending', runId, waitStage: 0 }).success);
  assert.equal(
    nexus.safeParse({ state: 'pending', runId, waitStage: 2 }).success,
    false,
  );
  assert.ok(activity.safeParse({ state: 'completed', runId, outcome }).success);
  assert.ok(
    nexus.safeParse({ state: 'completed', runId, waitStage: 2, outcome })
      .success,
  );
  assert.equal(
    activity.safeParse({ state: 'pending', runId, outcome }).success,
    false,
  );
  assert.equal(
    nexus.safeParse({ state: 'completed', runId, waitStage: 2 }).success,
    false,
  );
});

test('deployment statistics distinguish unrequested, unreported and measured values', () => {
  const observation: WireRecord = {
    workerDeploymentVersionInfo: {
      deploymentVersion: { deploymentName: 'deployment', buildId: 'build' },
    },
    versionTaskQueues: [
      {
        name: 'first',
        type: 1,
        stats: {},
        statsByPriorityKey: { '3': { approximateBacklogCount: '19' } },
      },
      { name: 'second', type: 2 },
    ],
  };
  const requested = inspectDeploymentVersionDescription(observation, true);
  assert.equal(requested.taskQueues[0]?.report.state, 'reported');
  assert.equal(requested.taskQueues[1]?.report.state, 'unreported');
  assert.deepEqual(
    inspectDeploymentVersionDescription(observation, false).taskQueues.map(
      ({ report }) => report.state,
    ),
    ['not-requested', 'not-requested'],
  );
  assert.deepEqual(inspectTaskQueuePartitions({}), {
    activityTaskQueuePartitions: [],
    workflowTaskQueuePartitions: [],
  });
});

test('Update references cannot substitute another Workflow or Update ID', () => {
  const execution: WorkflowExecution = {
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'default',
    workflowId: 'workflow',
    runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
  };
  assert.equal(
    updateResult(
      {
        stage: 2,
        updateRef: { workflowExecution: execution, updateId: 'update' },
      },
      execution,
      'update',
      {},
    ).stage,
    'accepted',
  );
  assert.throws(
    () =>
      updateResult(
        { stage: 2, updateRef: { workflowExecution: { workflowId: 'wrong' } } },
        execution,
        'update',
        {},
      ),
    /different Workflow execution or Update ID/,
  );
  assert.throws(
    () =>
      updateResult(
        { stage: 2, updateRef: { updateId: 'wrong' } },
        execution,
        'update',
        {},
      ),
    /different Workflow execution or Update ID/,
  );
});

test('execution statuses expose names and retain future numeric values', () => {
  assert.deepEqual(inspectWorkflowStatus(8), {
    status: 'paused',
    statusCode: 8,
  });
  assert.deepEqual(inspectWorkflowStatus(), {
    status: 'unspecified',
    statusCode: 0,
  });
  assert.deepEqual(inspectWorkflowStatus(91), {
    status: 'unknown',
    statusCode: 91,
  });
  assert.deepEqual(
    inspectActivityInformation({
      status: 7,
      attempt: 2,
      startDelay: { seconds: '10' },
    }).startDelay,
    { seconds: '10', nanos: 0 },
  );
  const nexus = inspectNexusInformation({
    status: 1,
    state: 3,
    operationToken: 'token',
  });
  assert.equal(nexus.status, 'running');
  assert.equal(nexus.state, 'started');
  assert.equal(nexus.operationToken, 'token');
});

test('endpoint targets distinguish external routing and reject conflicting routes', () => {
  const endpoint = {
    id: 'endpoint',
    version: '9007199254740997',
    spec: {
      name: 'example',
      target: { external: { url: 'https://example.org' } },
    },
  };
  assert.deepEqual(inspectNexusEndpoint(endpoint).target, {
    type: 'external',
    url: 'https://example.org',
  });
  assert.throws(
    () =>
      inspectNexusEndpoint({
        ...endpoint,
        spec: {
          ...endpoint.spec,
          target: {
            ...endpoint.spec.target,
            worker: { namespace: 'default', taskQueue: 'queue' },
          },
        },
      }),
    /mutually exclusive/,
  );
});

test('Schedule descriptions preserve action outcome and precise zero values', () => {
  const result = inspectScheduleDescription({
    conflictToken: 'YQ==',
    schedule: { state: { limitedActions: true } },
    info: {
      recentActions: [
        {
          scheduleTime: {},
          startWorkflowResult: {
            workflowId: 'workflow',
            runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
          },
          startWorkflowStatus: 2,
        },
        { scheduleTime: {} },
      ],
    },
  });
  assert.deepEqual(result.schedule.state.allowance, {
    type: 'limited',
    remaining: '0',
  });
  assert.equal(result.info.actionCount, '0');
  assert.deepEqual(
    result.info.recentActions.map((action) => action.type),
    ['workflow', 'unreported'],
  );
});

test('typed History details leave protobuf replay slots intact', () => {
  const wire = {
    eventId: '1',
    eventType: 1,
    workflowExecutionStartedEventAttributes: {
      workflowType: { name: 'probe' },
      inheritedPinnedVersion: {
        deploymentName: 'deployment',
        buildId: 'build',
      },
      versioningOverride: { autoUpgrade: true },
    },
  };
  const event = inspectHistoryEvent(wire);
  const details = inspectHistoryEventDetails(event);
  assert.equal(details.workflowType, 'probe');
  assert.deepEqual(details.inheritance, {
    type: 'pinned',
    version: { deployment: 'deployment', buildId: 'build' },
  });
  assert.deepEqual(details.versioningOverride, { type: 'auto-upgrade' });
  assert.deepEqual(encodeHistoryEvent(event), wire);
});

test('server metadata distinguishes missing capabilities from false flags', () => {
  assert.deepEqual(inspectSystemInformation({}).capabilities, {
    state: 'unreported',
  });
  const observed = inspectSystemInformation({
    capabilities: { nexus: true },
  }).capabilities;
  assert.ok(observed.state === 'reported');
  assert.equal(observed.flags.nexus, true);
  assert.equal(observed.flags.supportsSchedules, false);
  assert.deepEqual(
    inspectBatchExecution({
      type: 2,
      businessId: 'activity',
      runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
    }).type,
    'activity',
  );
});

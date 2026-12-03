import { describe, expect, test } from 'vitest';
import {
  countLine,
  countOf,
  dayText,
  focusOf,
  pinnedLabel,
  pinnedQuery,
  shareOf,
  stepPosition,
  taskTypeOf,
  versionRows,
} from '../../../src/pages/deployments/lib/deployment-facts.js';
import {
  deleteDeploymentRequest,
  deleteVersionRequest,
  rampRequest,
} from '../../../src/pages/deployments/lib/deployment-requests.js';
import type { DeploymentDescription } from '../../../src/pages/deployments/operations.js';
import { deploymentRow } from '../../../src/pages/deployment-list/lib/deployment-rows.js';

const summary = (build: string, status: string) =>
  ({
    deploymentVersion: { deployment: 'orders', buildId: build },
    status,
    statusCode: 0,
    drainage: { type: 'unreported' },
  }) as never;

const second = (iso: string) => ({
  seconds: String(Date.parse(iso) / 1000),
  nanos: 0,
});

const described = (
  versions: { build: string; status: string; created?: string }[],
  routing: unknown,
): DeploymentDescription =>
  ({
    conflictToken: 'dG9rZW4=',
    workerDeploymentInfo: {
      name: 'orders',
      versionSummaries: versions.map((version) =>
        summary(version.build, version.status),
      ),
    },
    routing,
    observation: {
      workerDeploymentInfo: {
        versionSummaries: versions.map((version) => ({
          deploymentVersion: {
            deploymentName: 'orders',
            buildId: version.build,
          },
          ...(version.created === undefined
            ? {}
            : { createTime: second(version.created) }),
        })),
      },
    },
  }) as never;

const target = (build: string) => ({
  type: 'version' as const,
  deployment: 'orders',
  buildId: build,
});
const rampingAt = (build: string, percentage: number) => ({
  current: target('b2'),
  ramp: { type: 'active', target: target(build), percentage },
});

describe('the rollout stepper', () => {
  test('stands where each status the server names has got to', () => {
    expect(stepPosition('ramping')).toBe(2);
    expect(stepPosition('current')).toBe(4);
    expect(stepPosition('draining')).toBe(4);
    expect(stepPosition('drained')).toBe(5);
  });

  test('puts a version that takes no runs, or has no named status, at Ramp', () => {
    for (const status of ['inactive', 'created', 'unspecified', 'unknown'])
      expect(stepPosition(status)).toBe(1);
  });
});

describe('the share of new runs a version takes', () => {
  test('is the ramp percentage for the ramping version and the rest for the current one', () => {
    const routing = rampingAt('b3', 25) as never;
    expect(shareOf(summary('b3', 'ramping'), routing)).toBe(25);
    expect(shareOf(summary('b2', 'current'), routing)).toBe(75);
  });

  test('is all of it for a current version with no ramp, and none is drawn for others', () => {
    const routing = {
      current: target('b2'),
      ramp: { type: 'inactive' },
    } as never;
    expect(shareOf(summary('b2', 'current'), routing)).toBe(100);
    expect(shareOf(summary('b1', 'draining'), routing)).toBeUndefined();
    expect(shareOf(summary('b4', 'drained'), routing)).toBeUndefined();
  });

  test('is zero for a ramping version the routing does not ramp', () => {
    const routing = {
      current: target('b2'),
      ramp: { type: 'inactive' },
    } as never;
    expect(shareOf(summary('b3', 'ramping'), routing)).toBe(0);
  });
});

describe('the versions of a deployment', () => {
  test('are listed newest first by the time the server says each was created', () => {
    const rows = versionRows(
      described(
        [
          { build: 'old', status: 'drained', created: '2026-10-30T09:00:00Z' },
          { build: 'new', status: 'ramping', created: '2026-11-20T09:00:00Z' },
          { build: 'mid', status: 'current', created: '2026-11-13T09:00:00Z' },
        ],
        rampingAt('new', 25),
      ),
    );
    expect(rows.map((row) => row.build)).toEqual(['new', 'mid', 'old']);
    expect(rows[0]).toMatchObject({ status: 'Ramping', share: 25 });
    expect(rows[1]).toMatchObject({ status: 'Current', share: 75 });
  });

  test('keep the server order, and say nothing of a creation time it did not give', () => {
    const rows = versionRows(
      described(
        [
          { build: 'a', status: 'current' },
          { build: 'b', status: 'draining' },
        ],
        rampingAt('zzz', 10),
      ),
    );
    expect(rows.map((row) => row.build)).toEqual(['a', 'b']);
    expect(rows.every((row) => row.createdAt === undefined)).toBe(true);
  });

  test('focus on the build the address names, else the ramping one, else the first', () => {
    const rows = versionRows(
      described(
        [
          { build: 'a', status: 'current' },
          { build: 'b', status: 'ramping' },
        ],
        rampingAt('b', 10),
      ),
    );
    expect(focusOf(rows, 'a')).toMatchObject({
      named: true,
      row: { build: 'a' },
    });
    expect(focusOf(rows, 'missing')).toMatchObject({
      named: false,
      row: { build: 'b' },
    });
    expect(
      focusOf(
        rows.filter((row) => row.build === 'a'),
        'missing',
      ),
    ).toMatchObject({ named: false, row: { build: 'a' } });
    expect(focusOf([], 'a')).toBeUndefined();
  });
});

describe('the Visibility query for the runs pinned to a build', () => {
  test('names the deployment and the build, and the status', () => {
    expect(pinnedQuery('orders', '2026.11.06', 'Running')).toBe(
      "TemporalWorkerDeploymentVersion = 'orders:2026.11.06' AND ExecutionStatus = 'Running'",
    );
    expect(pinnedQuery('orders', 'b1', 'Failed')).toBe(
      "TemporalWorkerDeploymentVersion = 'orders:b1' AND ExecutionStatus = 'Failed'",
    );
  });

  test('escapes a quote and a backslash in a name', () => {
    expect(pinnedQuery("o'rders", 'b\\1', 'Running')).toBe(
      "TemporalWorkerDeploymentVersion = 'o\\'rders:b\\\\1' AND ExecutionStatus = 'Running'",
    );
  });
});

describe('counts from Visibility', () => {
  test('a count that is not ready has no number, so it is never drawn as zero', () => {
    expect(countOf({ state: 'ready', value: 1204 })).toBe('1,204');
    expect(countOf({ state: 'ready', value: 0 })).toBe('0');
    expect(countOf({ state: 'loading' })).toBeUndefined();
    expect(countOf({ state: 'failed', code: 'UNAVAILABLE' })).toBeUndefined();
    expect(countOf(undefined)).toBeUndefined();
  });
});

describe('a count as a line says it', () => {
  test('gives the number with its noun once it is read', () => {
    expect(countLine({ state: 'ready', value: 38 }, 'running runs')).toEqual({
      label: '38 running runs',
      note: '',
    });
    expect(countLine({ state: 'ready', value: 0 }, 'failed runs')).toEqual({
      label: '0 failed runs',
      note: '',
    });
  });

  test('says counting while it is read and not reported only when it failed', () => {
    expect(countLine({ state: 'loading' }, 'running runs')).toEqual({
      label: 'Running runs',
      note: ': counting',
    });
    expect(countLine(undefined, 'running runs').note).toBe(': counting');
    expect(
      countLine({ state: 'failed', code: 'UNAVAILABLE' }, 'failed runs'),
    ).toEqual({ label: 'Failed runs', note: ': not reported' });
  });

  test('a draining build says the same of its pinned runs', () => {
    expect(pinnedLabel({ state: 'ready', value: 14 })).toBe(
      '14 runs still pinned',
    );
    expect(pinnedLabel({ state: 'loading' })).toBe('Counting pinned runs');
    expect(pinnedLabel({ state: 'failed', code: 'UNAVAILABLE' })).toBe(
      'Pinned runs not reported',
    );
  });
});

describe('a date', () => {
  const now = Date.parse('2026-11-20T21:45:00Z');
  test('reads as month and day in UTC, with the year when it is not this one', () => {
    expect(dayText(Date.parse('2026-11-13T23:59:00Z'), now)).toBe('Nov 13');
    expect(dayText(Date.parse('2025-12-31T23:59:00Z'), now)).toBe(
      'Dec 31, 2025',
    );
  });
});

describe('a task type code', () => {
  test('reads as workflow, activity or nexus', () => {
    expect(taskTypeOf(1)).toBe('workflow');
    expect(taskTypeOf(2)).toBe('activity');
    expect(taskTypeOf(3)).toBe('nexus');
    expect(taskTypeOf(0)).toBe('workflow');
  });
});

describe('the requests the page makes', () => {
  test('the ramp request carries the build, the token and the percentage', () => {
    expect(
      rampRequest({
        namespace: 'default',
        deployment: 'orders',
        buildId: 'b3',
        conflictToken: 'dG9rZW4=',
        percentage: 30,
      }),
    ).toEqual({
      namespace: 'default',
      deployment: 'orders',
      target: { type: 'version', buildId: 'b3' },
      conflictToken: 'dG9rZW4=',
      percentage: 30,
    });
  });

  test('the two deletes are plan requests for the deployment and for one build', () => {
    expect(deleteDeploymentRequest('default', 'orders')).toEqual({
      operation: 'deployment.delete',
      input: { namespace: 'default', deployment: 'orders' },
    });
    expect(deleteVersionRequest('default', 'orders', 'b1')).toEqual({
      operation: 'deployment.delete-version',
      input: { namespace: 'default', deployment: 'orders', buildId: 'b1' },
    });
  });
});

describe('a row of the deployments list', () => {
  const entry = (routing: unknown) =>
    ({ name: 'orders', routing, observation: {} }) as never;

  test('names the current version, the ramp and the draining builds, and links the ramping build', () => {
    const description = described(
      [
        { build: 'b3', status: 'ramping' },
        { build: 'b2', status: 'current' },
        { build: 'b1', status: 'draining' },
      ],
      rampingAt('b3', 25),
    );
    expect(
      deploymentRow(entry(rampingAt('b3', 25)), { kind: 'read', description }),
    ).toMatchObject({
      current: 'b2',
      currentIsBuild: true,
      ramping: { build: 'b3', percentage: 25 },
      draining: ['b1'],
      linkBuild: 'b3',
      unread: undefined,
    });
  });

  test('falls back to the listing when the description is refused, and says so', () => {
    const row = deploymentRow(entry(rampingAt('b3', 25)), {
      kind: 'failed',
      error: {
        code: 'FORBIDDEN',
        operationId: 'deployment.describe',
        message: 'No.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    });
    expect(row).toMatchObject({
      current: 'b2',
      draining: [],
      unread: 'FORBIDDEN',
    });
  });

  test('says Unversioned for a routing that names no current version, and has no link', () => {
    const row = deploymentRow(
      entry({ current: { type: 'unversioned' }, ramp: { type: 'inactive' } }),
      {
        kind: 'read',
        description: described([], {
          current: { type: 'unversioned' },
          ramp: { type: 'inactive' },
        }),
      },
    );
    expect(row).toMatchObject({
      current: 'Unversioned',
      currentIsBuild: false,
      linkBuild: undefined,
    });
  });
});

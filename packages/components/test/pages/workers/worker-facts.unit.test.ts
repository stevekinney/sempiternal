import { describe, expect, test } from 'vitest';
import {
  heartbeatStoppedAfterMs,
  hostOf,
  slotsOf,
  stoppedFirst,
  workerBuild,
  workerState,
} from '../../../src/lib/worker-facts.js';

describe('the state of a worker', () => {
  test('a running worker whose heartbeat is old has stopped heartbeating', () => {
    expect(workerState('running', 4_000)).toBe('Running');
    expect(workerState('running', heartbeatStoppedAfterMs)).toBe('Running');
    expect(workerState('running', heartbeatStoppedAfterMs + 1)).toBe(
      'Heartbeat stopped',
    );
  });

  test('a worker with no heartbeat keeps the status the registry gave', () => {
    expect(workerState('running', undefined)).toBe('Running');
    expect(workerState('shutting-down', 999_999)).toBe('Shutting down');
    expect(workerState('shutdown', 999_999)).toBe('Shut down');
    expect(workerState('unspecified', undefined)).toBe('Unknown');
  });

  test('workers whose heartbeat stopped sort first and the rest keep the registry order', () => {
    const rows = [
      { id: 'a', state: 'Running' as const },
      { id: 'b', state: 'Heartbeat stopped' as const },
      { id: 'c', state: 'Running' as const },
      { id: 'd', state: 'Heartbeat stopped' as const },
    ];
    expect(stoppedFirst(rows).map((row) => row.id)).toEqual([
      'b',
      'd',
      'a',
      'c',
    ]);
  });
});

describe('what a heartbeat reports', () => {
  test('slots are read from the kind asked for, and an absent record is not reported', () => {
    const heartbeat = {
      workflowTaskSlotsInfo: { currentUsedSlots: 1, currentAvailableSlots: 7 },
      activityTaskSlotsInfo: { currentAvailableSlots: -1 },
    };
    expect(slotsOf(heartbeat, 'workflow')).toEqual({ used: 1, available: 7 });
    expect(slotsOf(heartbeat, 'activity')).toBeUndefined();
    expect(slotsOf({}, 'workflow')).toBeUndefined();
  });

  test('protobuf leaves a zero out, so a record with no used count has none in use', () => {
    expect(
      slotsOf(
        { workflowTaskSlotsInfo: { currentAvailableSlots: 8 } },
        'workflow',
      ),
    ).toEqual({
      used: 0,
      available: 8,
    });
  });

  test('host utilisation is a ratio, and anything else is not reported', () => {
    expect(
      hostOf({
        hostInfo: { currentHostCpuUsage: 0.95, currentHostMemUsage: 2 },
      }),
    ).toEqual({
      cpu: 0.95,
      memory: undefined,
    });
    expect(hostOf({})).toEqual({ cpu: undefined, memory: undefined });
  });

  test('a build is read from the deployment version', () => {
    expect(workerBuild({ deploymentVersion: { buildId: '2026.11.20' } })).toBe(
      '2026.11.20',
    );
    expect(workerBuild({ deploymentVersion: { buildId: '' } })).toBeUndefined();
    expect(workerBuild({})).toBeUndefined();
  });
});

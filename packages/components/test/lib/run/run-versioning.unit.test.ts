import { describe, expect, it } from 'vitest';
import {
  historyLengthOf,
  resetRunIdOf,
  versioningOf,
} from '../../../src/lib/run/run-versioning.js';
import type { WorkflowDescription } from '../../../src/lib/run/operations.js';

type Input = Pick<WorkflowDescription, 'observation' | 'versioningOverride'>;
const described = (
  observation: unknown,
  versioningOverride: Input['versioningOverride'] = { type: 'none' },
): Input => ({
  observation: observation as Input['observation'],
  versioningOverride,
});
const info = (versioningInfo: unknown) => ({
  workflowExecutionInfo: { historyLength: '16', versioningInfo },
});

describe('the version box of a run', () => {
  it('reads the deployment, the build and a pinned behavior from the description', () => {
    expect(
      versioningOf(
        described(
          info({
            behavior: 1,
            deploymentVersion: {
              deploymentName: 'orders',
              buildId: '2026.11.13',
            },
          }),
        ),
      ),
    ).toEqual({
      deployment: 'orders',
      buildId: '2026.11.13',
      behavior: 'pinned',
      override: { type: 'none' },
      overrideBy: undefined,
    });
  });

  it('reads auto-upgrade, and the string form of the behavior', () => {
    expect(
      versioningOf(
        described(
          info({
            behavior: 2,
            deploymentVersion: { deploymentName: 'o', buildId: 'b' },
          }),
        ),
      ).behavior,
    ).toBe('auto-upgrade');
    expect(
      versioningOf(
        described(
          info({
            behavior: 'VERSIONING_BEHAVIOR_PINNED',
            deploymentVersion: { deploymentName: 'o', buildId: 'b' },
          }),
        ),
      ).behavior,
    ).toBe('pinned');
  });

  it('falls back to the older deployment series shape', () => {
    expect(
      versioningOf(
        described(
          info({ deployment: { seriesName: 'orders', buildId: 'b1' } }),
        ),
      ),
    ).toMatchObject({
      deployment: 'orders',
      buildId: 'b1',
    });
  });

  it('reports an override, and who set it when the description says', () => {
    expect(
      versioningOf(
        described(
          info({
            behavior: 1,
            deploymentVersion: { deploymentName: 'orders', buildId: 'a' },
            versioningOverride: { identity: 'dana@example' },
          }),
          {
            type: 'pinned',
            behavior: 1,
            version: { deployment: 'orders', buildId: 'b' },
          },
        ),
      ),
    ).toMatchObject({
      override: { type: 'pinned', buildId: 'b' },
      overrideBy: 'dana@example',
    });
    expect(
      versioningOf(
        described(info({}), {
          type: 'one-time',
          version: { deployment: 'orders', buildId: 'c' },
        }),
      ).override,
    ).toEqual({ type: 'one-time', buildId: 'c' });
    expect(
      versioningOf(described(info({}), { type: 'auto-upgrade' })).override,
    ).toEqual({ type: 'auto-upgrade' });
  });

  it('names no author for a run with no override, and invents none', () => {
    expect(
      versioningOf(
        described(info({ versioningOverride: { identity: 'dana@example' } })),
      ).overrideBy,
    ).toBeUndefined();
    expect(
      versioningOf(described(info({}), { type: 'auto-upgrade' })).overrideBy,
    ).toBeUndefined();
  });

  it('reports nothing for a run that does not use worker versioning, and keeps no prototype override state', () => {
    expect(versioningOf(described({ workflowExecutionInfo: {} }))).toEqual({
      deployment: undefined,
      buildId: undefined,
      behavior: undefined,
      override: { type: 'none' },
      overrideBy: undefined,
    });
    expect(versioningOf(described('not an observation'))).toMatchObject({
      deployment: undefined,
    });
  });
});

describe('what else the description says', () => {
  it('reads how many events the History holds', () => {
    expect(historyLengthOf(described(info({})))).toBe(16);
    expect(historyLengthOf(described({}))).toBeUndefined();
  });

  it('reads the run a reset of this run started', () => {
    expect(
      resetRunIdOf(
        described({ workflowExtendedInfo: { resetRunId: 'new-run' } }),
      ),
    ).toBe('new-run');
    expect(resetRunIdOf(described({}))).toBeUndefined();
  });
});

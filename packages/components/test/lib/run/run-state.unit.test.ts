import { describe, expect, it } from 'vitest';
import {
  deriveRunState,
  failureOffered,
  offeredTabs,
  statusWordOf,
  type ExplainReading,
} from '../../../src/lib/run/run-state.js';
import type { WorkflowExplanation } from '../../../src/lib/run/operations.js';

const explainWith = (
  taskQueue: WorkflowExplanation['taskQueue'],
): ExplainReading => ({
  state: 'read',
  explanation: { taskQueue } as WorkflowExplanation,
});
const observed = (
  recentPollers: Extract<
    WorkflowExplanation['taskQueue'],
    { state: 'observed' }
  >['recentPollers'],
): ExplainReading =>
  explainWith({
    state: 'observed',
    name: 'orders',
    observedAt: 1,
    statistics: { state: 'unreported' },
    recentPollers,
  });

describe('the run state is derived once', () => {
  it('is open with workers when the queue reports pollers', () => {
    expect(
      deriveRunState(
        { status: 'running' },
        observed({ state: 'reported', count: 2 }),
      ),
    ).toEqual({
      phase: 'open',
      status: 'running',
      workers: 'polling',
      queue: 'orders',
    });
  });

  it('is open with no worker only when the queue reports zero pollers', () => {
    expect(
      deriveRunState(
        { status: 'running' },
        observed({ state: 'reported', count: 0 }),
      ),
    ).toMatchObject({ phase: 'open', workers: 'none' });
  });

  it('does not call an unavailable poller count "no worker"', () => {
    expect(
      deriveRunState(
        { status: 'running' },
        observed({ state: 'unavailable', code: 'UNAVAILABLE' }),
      ),
    ).toMatchObject({ phase: 'open', workers: 'unknown', queue: 'orders' });
    expect(
      deriveRunState(
        { status: 'running' },
        explainWith({ state: 'unavailable', code: 'UNAVAILABLE' }),
      ),
    ).toMatchObject({ workers: 'unknown' });
    expect(
      deriveRunState(
        { status: 'running' },
        { state: 'failed', code: 'UNAVAILABLE' },
      ),
    ).toMatchObject({
      workers: 'unknown',
    });
  });

  it('is open and paused for a paused run', () => {
    expect(deriveRunState({ status: 'paused' }, undefined)).toMatchObject({
      phase: 'open',
      status: 'paused',
    });
  });

  it.each([
    'completed',
    'failed',
    'canceled',
    'terminated',
    'continued-as-new',
    'timed-out',
  ] as const)(
    'is closed for a %s run, whatever the explanation says',
    (status) => {
      expect(
        deriveRunState({ status }, observed({ state: 'reported', count: 0 })),
      ).toEqual({ phase: 'closed', status });
    },
  );

  it('says one word for each state', () => {
    expect(statusWordOf(deriveRunState({ status: 'running' }, undefined))).toBe(
      'Running',
    );
    expect(statusWordOf(deriveRunState({ status: 'paused' }, undefined))).toBe(
      'Paused',
    );
    expect(statusWordOf(deriveRunState({ status: 'failed' }, undefined))).toBe(
      'Failed',
    );
    expect(
      statusWordOf(deriveRunState({ status: 'continued-as-new' }, undefined)),
    ).toBe('Continued as new');
    expect(
      statusWordOf(deriveRunState({ status: 'timed-out' }, undefined)),
    ).toBe('Timed out');
  });
});

describe('the tabs a run offers', () => {
  const labels = (status: Parameters<typeof deriveRunState>[0]['status']) =>
    offeredTabs(deriveRunState({ status }, undefined)).map(
      ({ label }) => label,
    );

  it('offers the Failure tab to a failed closed run and to no other', () => {
    expect(labels('failed')).toEqual([
      'Now',
      'History',
      'Failure',
      'Messages',
      'Payloads',
      'Actions',
    ]);
    for (const status of [
      'running',
      'paused',
      'completed',
      'canceled',
      'terminated',
      'continued-as-new',
      'timed-out',
    ] as const)
      expect(labels(status)).toEqual([
        'Now',
        'History',
        'Messages',
        'Payloads',
        'Actions',
      ]);
  });

  it('holds the five tabs every run has until the run is known', () => {
    expect(offeredTabs(undefined).map(({ label }) => label)).toEqual([
      'Now',
      'History',
      'Messages',
      'Payloads',
      'Actions',
    ]);
    expect(failureOffered(undefined)).toBe(false);
  });
});

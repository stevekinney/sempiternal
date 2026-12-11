import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemporalOperationError } from 'sempiternal-web';
import type { HistoryEvent, WorkflowExecution } from 'sempiternal-web';
import {
  heldBy,
  heldLine,
  isActionId,
  operationOf,
  proposedCalls,
  rowsOf,
  unavailableHeading,
} from '../../../src/pages/run-actions/lib/actions.js';
import {
  aroundPoint,
  boundaryWords,
  effectsOf,
  lookupEvent,
} from '../../../src/pages/run-actions/lib/reset.js';
import {
  needsBuild,
  overrideOf,
  overrideText,
  pollerBuild,
  previewOf,
  showsOverride,
} from '../../../src/pages/run-actions/lib/version.js';
import {
  cancelWorkflow,
  changeVersion,
  deleteWorkflow,
  pauseWorkflow,
  resetWorkflow,
  resumeWorkflow,
  exportHistory,
  terminateWorkflow,
} from '../../../src/pages/run-actions/operations.js';
import {
  createPipeline,
  lookAttempts,
  lookEveryMilliseconds,
  stepsOf,
} from '../../../src/pages/run-actions/resources/pipeline.svelte.js';
import type { RunVersioning } from '../../../src/lib/run/run-versioning.js';

const execution: WorkflowExecution = {
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'default',
  workflowId: 'order-4f2a',
  runId: 'c0ffee00-0000-4000-8000-c0ffee000001',
};

describe('the rows of the list', () => {
  it('offers Reset and Export to every run, and sorts the rest by whether the run is open', () => {
    for (const state of [
      { closed: false, paused: false },
      { closed: false, paused: true },
      { closed: true, paused: false },
    ]) {
      const rows = rowsOf(state);
      expect(rows.find((row) => row.id === 'reset')?.available).toBe(true);
      expect(rows.find((row) => row.id === 'export')?.available).toBe(true);
    }
    const open = rowsOf({ closed: false, paused: false });
    expect(open.filter((row) => !row.available).map((row) => row.id)).toEqual([
      'delete',
    ]);
    const closed = rowsOf({ closed: true, paused: false });
    expect(closed.filter((row) => !row.available).map((row) => row.id)).toEqual(
      ['version', 'cancel', 'terminate', 'pause'],
    );
    expect(unavailableHeading(true)).toBe('For open runs only');
    expect(unavailableHeading(false)).toBe('For closed runs only');
  });

  it('turns the Pause row into Resume once the run is paused, and names the call each stands for', () => {
    const title = (paused: boolean) =>
      rowsOf({ closed: false, paused }).find((row) => row.id === 'pause')
        ?.title;
    expect(title(false)).toBe('Pause');
    expect(title(true)).toBe('Resume');
    expect(operationOf('pause', false)).toBe(pauseWorkflow.descriptor.id);
    expect(operationOf('pause', true)).toBe(resumeWorkflow.descriptor.id);
    expect(operationOf('export', false)).toBeUndefined();
  });

  it('reads an action id from an address, and nothing else', () => {
    expect(isActionId('pause')).toBe(true);
    expect(isActionId('priority')).toBe(false);
    expect(isActionId(null)).toBe(false);
  });
});

describe('what a report holds back', () => {
  it('holds back a call the host blocks, but not a reviewed action on a plan-only host', () => {
    expect(heldBy('disabled', 'pause')).toBe('disabled');
    expect(heldBy('plan-required', 'pause')).toBe('plan-required');
    expect(heldBy('plan-required', 'terminate')).toBeNull();
    expect(heldBy('available', 'pause')).toBeNull();
    expect(heldBy(undefined, 'pause')).toBeNull();
    expect(heldLine('disabled')).toBe('Turned off on this connection');
  });
});

describe('the calls the host is asked about', () => {
  it('proposes every call with an input its operation accepts, so no verdict is invalid input', () => {
    const operations = [
      resetWorkflow,
      changeVersion,
      cancelWorkflow,
      terminateWorkflow,
      deleteWorkflow,
      pauseWorkflow,
      resumeWorkflow,
      exportHistory,
    ];
    const calls = proposedCalls(execution);
    expect(calls.map((call) => call.operation)).toEqual(
      operations.map((operation) => operation.descriptor.id),
    );
    for (const [index, call] of calls.entries()) {
      const parsed = operations[index]?.input.safeParse(call.input);
      expect(parsed?.success, call.operation).toBe(true);
    }
    // Asked for with one constant input each, so choosing a reset point never asks again.
    expect(JSON.stringify(proposedCalls(execution))).toBe(
      JSON.stringify(calls),
    );
  });
});

const event = (
  eventId: string,
  type: string,
  eventType: number,
  seconds: number,
  attributes: Record<string, unknown> = {},
) =>
  ({
    eventId,
    type,
    eventType,
    eventTime: { seconds: String(seconds), nanos: 0 },
    metadata: {},
    attributes,
  }) as unknown as HistoryEvent;

const history: HistoryEvent[] = [
  event('1', 'workflow-execution-started', 1, 100),
  event('2', 'workflow-task-scheduled', 5, 100),
  event('3', 'workflow-task-started', 6, 100),
  event('4', 'workflow-task-completed', 7, 101),
  event('5', 'activity-task-scheduled', 10, 101, {
    activityId: '1',
    activityType: { name: 'reserveStock' },
  }),
  event('6', 'activity-task-started', 11, 102, { scheduledEventId: '5' }),
  event('7', 'activity-task-completed', 12, 103, { scheduledEventId: '5' }),
  event('8', 'workflow-task-scheduled', 5, 103),
  event('9', 'workflow-task-started', 6, 103),
  event('10', 'workflow-task-completed', 7, 104),
  event('11', 'timer-started', 17, 104, {
    timerId: 'cooldown',
    startToFireTimeout: { seconds: '30', nanos: 0 },
  }),
];

describe('what a reset does', () => {
  it('keeps the events before the point and runs again the work that began at or after it', () => {
    expect(effectsOf('3', history)).toEqual({
      kept: 2,
      rerun: [
        { kind: 'activity', name: 'reserveStock' },
        { kind: 'timer', name: 'cooldown' },
      ],
    });
    expect(effectsOf('9', history)).toEqual({
      kept: 8,
      rerun: [{ kind: 'timer', name: 'cooldown' }],
    });
    expect(effectsOf('11', history).rerun).toEqual([
      { kind: 'timer', name: 'cooldown' },
    ]);
  });

  it('says nothing runs again for a history it has no work in', () => {
    expect(effectsOf('3', []).rerun).toEqual([]);
    expect(effectsOf('3', []).kept).toBe(2);
  });

  it('checks an Event ID against the events read', () => {
    expect(lookupEvent('', history, true)).toEqual({
      ok: false,
      text: 'Enter an Event ID, such as 4.',
    });
    expect(lookupEvent('0', history, true).ok).toBe(false);
    expect(lookupEvent('4', history, true)).toEqual({
      ok: true,
      eventId: '4',
      text: 'Event #4 is a reset point. It is selected above.',
    });
    expect(lookupEvent('5', history, true)).toMatchObject({
      ok: false,
      text: expect.stringContaining(
        'Event #5 (activity task scheduled) is not a workflow task event',
      ),
    });
    expect(lookupEvent('99', history, true)).toEqual({
      ok: false,
      text: 'This run has no event #99. Its history ends at #11.',
    });
    // A History that was not read to its end cannot say where it ends.
    expect(lookupEvent('99', history, false)).toEqual({
      ok: false,
      text: 'Event #99 is not in the part of the history this page has read.',
    });
  });

  it('names the events around a point only when they are on the same page', () => {
    const header = (eventId: string, type: string) => ({
      eventId,
      type,
      eventType: 6,
    });
    expect(
      aroundPoint({
        boundary: header('3', 'workflow-task-started'),
        previous: header('2', 'workflow-task-scheduled'),
        next: header('4', 'workflow-task-completed'),
      }),
    ).toBe(
      'After #2 workflow task scheduled, before #4 workflow task completed',
    );
    expect(
      aroundPoint({ boundary: header('3', 'workflow-task-started') }),
    ).toBe('');
    expect(boundaryWords(7)).toBe('workflow task completed');
  });
});

const versioning = (overrides: Partial<RunVersioning> = {}): RunVersioning => ({
  deployment: 'orders',
  buildId: '2026.11.2',
  behavior: 'auto-upgrade',
  override: { type: 'none' },
  overrideBy: undefined,
  ...overrides,
});

describe('the worker version change', () => {
  it('says what each override does to the next workflow task', () => {
    const run = versioning();
    expect(previewOf('pinned', '2026.11.3', run, '2026.11.3').next).toBe(
      '2026.11.3',
    );
    expect(previewOf('one-time', '2026.11.3', run, '2026.11.3').after).toBe(
      'Moves once, then follows the current build again.',
    );
    expect(
      previewOf(
        'one-time',
        '2026.11.3',
        versioning({ behavior: 'pinned' }),
        '2026.11.3',
      ).after,
    ).toBe('Moves once, then stays pinned to 2026.11.3.');
    expect(previewOf('auto-upgrade', undefined, run, '2026.11.3').next).toBe(
      '2026.11.3',
    );
    expect(
      previewOf(
        'clear',
        undefined,
        versioning({ behavior: 'pinned' }),
        '2026.11.3',
      ).next,
    ).toBe('2026.11.2');
    expect(needsBuild('pinned')).toBe(true);
    expect(needsBuild('clear')).toBe(false);
  });

  it('builds the gateway override, and none while a build is needed and not chosen', () => {
    expect(overrideOf('clear', undefined, undefined)).toEqual({
      type: 'clear',
    });
    expect(overrideOf('auto-upgrade', undefined, undefined)).toEqual({
      type: 'auto-upgrade',
    });
    expect(overrideOf('pinned', 'orders', '2026.11.3')).toEqual({
      type: 'pinned',
      deployment: 'orders',
      buildId: '2026.11.3',
    });
    expect(overrideOf('one-time', 'orders', undefined)).toBeUndefined();
    expect(overrideOf('one-time', undefined, '2026.11.3')).toBeUndefined();
    for (const type of ['pinned', 'one-time'] as const) {
      expect(
        changeVersion.input.safeParse({
          execution,
          override: overrideOf(type, 'orders', '2026.11.3'),
        }).success,
      ).toBe(true);
    }
  });

  it('is seen when Describe shows what the override asked for', () => {
    expect(
      showsOverride(
        'pinned',
        '2026.11.3',
        versioning({ override: { type: 'pinned', buildId: '2026.11.3' } }),
      ),
    ).toBe(true);
    expect(
      showsOverride(
        'pinned',
        '2026.11.3',
        versioning({ override: { type: 'pinned', buildId: '2026.11.2' } }),
      ),
    ).toBe(false);
    expect(
      showsOverride(
        'auto-upgrade',
        undefined,
        versioning({ override: { type: 'auto-upgrade' } }),
      ),
    ).toBe(true);
    expect(showsOverride('clear', undefined, versioning())).toBe(true);
    // A one-time move is seen once it has cleared itself and the run is on the build.
    expect(
      showsOverride(
        'one-time',
        '2026.11.3',
        versioning({ buildId: '2026.11.3' }),
      ),
    ).toBe(true);
    expect(showsOverride('one-time', '2026.11.3', versioning())).toBe(false);
    expect(
      showsOverride(
        'one-time',
        '2026.11.3',
        versioning({ override: { type: 'one-time', buildId: '2026.11.3' } }),
      ),
    ).toBe(false);
  });

  it('says the override the way the Now line says it', () => {
    expect(overrideText(versioning())).toBe('No override');
    expect(
      overrideText(versioning({ override: { type: 'pinned', buildId: 'b' } })),
    ).toBe('Override: pinned to b');
    expect(
      overrideText(versioning({ override: { type: 'auto-upgrade' } })),
    ).toBe('Override: upgrade automatically');
  });

  it('reads the build a poller is on from its own record', () => {
    expect(pollerBuild({ deploymentOptions: { buildId: 'b1' } })).toBe('b1');
    expect(pollerBuild({ workerVersionCapabilities: { buildId: 'b2' } })).toBe(
      'b2',
    );
    expect(pollerBuild({})).toBeUndefined();
    expect(pollerBuild(null)).toBeUndefined();
    expect(pollerBuild({ deploymentOptions: { buildId: '' } })).toBeUndefined();
  });
});

describe('the steps of a command', () => {
  const labels = { preflight: 'ready', verify: 'Seen as paused' };
  const states = (phase: Parameters<typeof stepsOf>[0]) =>
    stepsOf(phase, labels).map((step) => step.state);

  it('walks from preflight to seen, one step at a time', () => {
    expect(states('sending')).toEqual(['done', 'active', 'pending', 'pending']);
    expect(states('checking')).toEqual(['done', 'done', 'done', 'active']);
    expect(states('seen')).toEqual(['done', 'done', 'done', 'done']);
  });

  it('ends an unknown outcome on neutral marks and no busy one, with the last step unknown', () => {
    expect(states('unknown')).toEqual(['done', 'done', 'unknown', 'unknown']);
    expect(states('unknown')).not.toContain('active');
    expect(stepsOf('unknown', labels).at(-1)?.description).toBe(
      'Not known: the outcome of the request is unknown.',
    );
  });

  it('stops a change this page cannot see on a waiting step, not a busy one', () => {
    const waiting = stepsOf('waiting', {
      ...labels,
      waiting: { label: 'Waiting to observe', description: 'No worker.' },
    });
    expect(waiting.map((step) => step.state)).toEqual([
      'done',
      'done',
      'done',
      'waiting',
    ]);
    expect(waiting.at(-1)?.label).toBe('Waiting to observe');
    expect(states('not-seen')).not.toContain('active');
    expect(stepsOf('not-seen', labels).at(-1)?.label).toBe('Not seen yet');
  });
});

describe('a command pipeline', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const refusal = (code: 'UNKNOWN_OUTCOME' | 'FORBIDDEN') =>
    new TemporalOperationError({
      code,
      operationId: 'workflow.pause',
      message: 'No.',
      retry: code === 'UNKNOWN_OUTCOME' ? 'reconcile-first' : 'do-not-retry',
      outcome: code === 'UNKNOWN_OUTCOME' ? 'unknown' : 'not-dispatched',
    });

  it('sends once, looks at Describe, and is seen when Describe shows the change', async () => {
    const send = vi.fn(async () => undefined);
    const seen = vi.fn(async () => true);
    const pipeline = createPipeline({ send, seen });
    expect(pipeline.shown).toBe(false);
    await pipeline.start();
    expect(pipeline.phase).toBe('seen');
    expect(send).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(pipeline.shown).toBe(true);
  });

  it('looks again a second and a half later, up to six times, then says it did not see it', async () => {
    const seen = vi.fn(async () => false);
    const pipeline = createPipeline({ send: async () => undefined, seen });
    const started = pipeline.start();
    await vi.advanceTimersByTimeAsync(lookEveryMilliseconds * lookAttempts);
    await started;
    expect(seen).toHaveBeenCalledTimes(lookAttempts);
    expect(pipeline.phase).toBe('not-seen');
  });

  it('is seen on a later look, and stops looking', async () => {
    let looks = 0;
    const seen = vi.fn(async () => ++looks === 3);
    const pipeline = createPipeline({ send: async () => undefined, seen });
    const started = pipeline.start();
    await vi.advanceTimersByTimeAsync(lookEveryMilliseconds * 3);
    await started;
    expect(pipeline.phase).toBe('seen');
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it('does not look when nothing this page can read would show the change yet', async () => {
    const seen = vi.fn(async () => true);
    const pipeline = createPipeline({
      send: async () => undefined,
      seen,
      canSee: () => false,
    });
    await pipeline.start();
    expect(pipeline.phase).toBe('waiting');
    expect(seen).not.toHaveBeenCalled();
  });

  it('ends an unknown outcome there, never sends again, and keeps the outcome when reset', async () => {
    const send = vi.fn(async () => {
      throw refusal('UNKNOWN_OUTCOME');
    });
    const pipeline = createPipeline({ send, seen: async () => true });
    await pipeline.start();
    expect(pipeline.phase).toBe('unknown');
    expect(pipeline.error?.code).toBe('UNKNOWN_OUTCOME');
    await pipeline.start();
    pipeline.reset();
    expect(pipeline.phase).toBe('unknown');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps the control after a refusal with a known outcome, and may be sent again', async () => {
    let calls = 0;
    const send = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw refusal('FORBIDDEN');
    });
    const pipeline = createPipeline({ send, seen: async () => true });
    await pipeline.start();
    expect(pipeline.phase).toBe('failed');
    expect(pipeline.shown).toBe(false);
    expect(pipeline.error?.code).toBe('FORBIDDEN');
    await pipeline.start();
    expect(pipeline.phase).toBe('seen');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('goes back to the control when reset after it finished', async () => {
    const pipeline = createPipeline({
      send: async () => undefined,
      seen: async () => true,
    });
    await pipeline.start();
    pipeline.reset();
    expect(pipeline.phase).toBe('idle');
  });
});

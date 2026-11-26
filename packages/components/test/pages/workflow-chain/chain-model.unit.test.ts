import { describe as suite, expect, test } from 'vitest';
import {
  buildChain,
  buildChanges,
  buildSpans,
  traceFacts,
  usesBuilds,
  type DescriptionResult,
} from '../../../src/pages/workflow-chain/lib/chain-model.js';
import {
  limitsCanReadFurther,
  traceStoppedCopy,
} from '../../../src/pages/workflow-chain/lib/trace-copy.js';
import {
  historyNote,
  buildNote,
} from '../../../src/pages/workflow-chain/lib/run-notes.js';
import { traceLimitOf } from '../../../src/pages/workflow-chain/lib/trace-limits.js';
import { workflowIdQuery } from '../../../src/pages/workflow-chain/lib/query.js';
import { describe, execution, runId } from './support.js';

const read = (description: ReturnType<typeof describe>): DescriptionResult => ({
  state: 'read',
  description: description as never,
});

function chainOf(
  specs: {
    number: number;
    build?: string;
    events?: number;
    status?: 'running' | 'completed' | 'continued-as-new';
  }[],
  failed: Record<number, string> = {},
) {
  const newest = specs.at(-1)!;
  const descriptions = new Map<string, DescriptionResult>();
  for (const spec of specs)
    descriptions.set(
      runId(spec.number),
      failed[spec.number] === undefined
        ? read(describe(spec.number, spec))
        : { state: 'failed', code: failed[spec.number]!, message: 'x' },
    );
  return buildChain({
    workflowId: 'account-1',
    namespace: 'default',
    newest: describe(newest.number, newest) as never,
    listed: specs.map((spec) => ({
      ...describe(spec.number, spec),
      observation: {},
    })) as never,
    trace: undefined,
    descriptions,
  });
}

suite('buildChain', () => {
  test('lists the runs newest first', () => {
    const runs = chainOf([
      { number: 1 },
      { number: 2 },
      { number: 3, status: 'completed' },
    ]);
    expect(runs.map((run) => run.runId)).toEqual([
      runId(3),
      runId(2),
      runId(1),
    ]);
  });

  test('takes each build from the description of its own run', () => {
    const runs = chainOf([
      { number: 1, build: 'a', events: 9 },
      { number: 2, build: 'b', events: 9 },
    ]);
    expect(
      runs.map((run) => run.build.kind === 'known' && run.build.label),
    ).toEqual(['b', 'a']);
    expect(usesBuilds(runs)).toBe(true);
    expect(buildChanges(runs)).toEqual([
      { from: 'a', to: 'b', newerRunId: runId(2) },
    ]);
  });

  test('draws no separator between runs on one build', () => {
    const runs = chainOf([
      { number: 1, build: 'a', events: 9 },
      { number: 2, build: 'a', events: 9 },
      { number: 3, build: 'a', events: 9 },
    ]);
    expect(buildChanges(runs)).toEqual([]);
    expect(buildSpans(runs)).toEqual([{ label: 'a', count: 3 }]);
  });

  test('a chain with no reported build uses no builds', () => {
    const runs = chainOf([
      { number: 1, events: 9 },
      { number: 2, events: 9 },
    ]);
    expect(usesBuilds(runs)).toBe(false);
    expect(runs.every((run) => run.build.kind === 'unreported')).toBe(true);
  });

  test('an open run that has not completed a workflow task has no build yet', () => {
    const runs = chainOf([
      { number: 1, build: 'a', events: 9 },
      { number: 2, status: 'running', events: 3 },
    ]);
    expect(runs[0]?.build.kind).toBe('no-workflow-task');
    expect(buildNote(runs[0]!)).toContain('has not completed a workflow task');
    // An open run with four events has completed one, so a missing build is not explained by it.
    const later = chainOf([{ number: 1, status: 'running', events: 4 }]);
    expect(later[0]?.build.kind).toBe('unreported');
  });

  test('a run whose description is not found is aged out and compared with nothing', () => {
    const runs = chainOf(
      [
        { number: 1 },
        { number: 2, build: 'a', events: 9 },
        { number: 3, build: 'b', events: 9 },
      ],
      { 1: 'NOT_FOUND' },
    );
    expect(runs.at(-1)?.build.kind).toBe('aged-out');
    expect(buildChanges(runs)).toHaveLength(1);
    expect(historyNote(runs.at(-1)!, true)).toBeDefined();
  });

  test('a trace that could not be read is not repeated under every run, and no run names the Event that closed it', () => {
    const runs = chainOf([
      { number: 1, build: 'a', events: 9 },
      { number: 2, build: 'a', events: 9 },
    ]);
    for (const run of runs) expect(historyNote(run, false)).toBeUndefined();
    for (const run of runs)
      expect(historyNote(run, true) ?? '').not.toMatch(/Closed by|Followed by/);
  });

  test('a description that failed for another reason names the code', () => {
    const runs = chainOf(
      [{ number: 1 }, { number: 2, build: 'a', events: 9 }],
      { 1: 'UNAVAILABLE' },
    );
    expect(buildNote(runs.at(-1)!)).toBe(
      'Build not known: the run could not be described.',
    );
    expect(runs.at(-1)!.build).toMatchObject({ code: 'UNAVAILABLE' });
  });

  test('a chain on two deployments labels builds with the deployment', () => {
    const newest = describe(2, { build: 'x' }) as never;
    const other = describe(1, { build: 'x' });
    (
      other.observation.workflowExecutionInfo.versioningInfo as any
    ).deploymentVersion.deploymentName = 'other';
    const runs = buildChain({
      workflowId: 'account-1',
      namespace: 'default',
      newest,
      listed: [{ ...other, observation: {} }] as never,
      trace: undefined,
      descriptions: new Map([[runId(1), read(other)]]),
    });
    expect(
      runs.map((run) => run.build.kind === 'known' && run.build.label),
    ).toEqual(['accounts:x', 'other:x']);
  });
});

suite('trace facts and copy', () => {
  const limits = { maxRuns: 2, maxEventsPerRun: 500 };
  test('counts the runs the trace did not reach and names maxRuns', () => {
    const trace = {
      root: execution(3),
      nodes: [2, 3].map((number) => ({
        execution: execution(number),
        history: 'complete' as const,
        inspectedEvents: 5,
      })),
      edges: [],
      partial: true,
      limits,
      observation: {},
    };
    const runs = chainOf([{ number: 1 }, { number: 2 }, { number: 3 }]);
    const facts = traceFacts(
      trace as never,
      runs.map((run) => ({
        ...run,
        history: run.runId === runId(1) ? 'not-inspected' : 'complete',
      })) as never,
      {
        workflowId: 'account-1',
        namespace: 'default',
      },
    );
    expect(facts).toMatchObject({
      inspected: 2,
      total: 3,
      notReached: 1,
      atRunLimit: true,
    });
    expect(traceStoppedCopy(facts)).toBe(
      'It inspected 2 of 3 runs, because maxRuns is 2. The oldest run is not inspected.',
    );
  });

  test('a run whose History aged out is unreadable, not inspected', () => {
    const trace = {
      root: execution(3),
      nodes: [
        { execution: execution(2), history: 'unavailable' as const },
        {
          execution: execution(3),
          history: 'complete' as const,
          inspectedEvents: 5,
        },
      ],
      edges: [],
      partial: true,
      limits,
      observation: {},
    };
    const facts = traceFacts(
      trace as never,
      chainOf([{ number: 2 }, { number: 3 }]) as never,
      { workflowId: 'account-1', namespace: 'default' },
    );
    expect(facts).toMatchObject({ inspected: 1, total: 2, unreadable: 1 });
  });

  test('says how many runs were cut off at the event limit', () => {
    expect(
      traceStoppedCopy({
        inspected: 8,
        total: 8,
        notReached: 0,
        cutOff: 5,
        unreadable: 0,
        atRunLimit: true,
        partial: true,
        limits: { maxRuns: 8, maxEventsPerRun: 10 },
      }),
    ).toBe('It inspected 8 of 8 runs. 5 runs were cut off at 10 events.');
  });

  test('runs whose History aged out are not counted as inspected, and no limit reads them', () => {
    const facts = {
      inspected: 2,
      total: 4,
      notReached: 0,
      cutOff: 0,
      unreadable: 2,
      atRunLimit: false,
      partial: true,
      limits: { maxRuns: 8, maxEventsPerRun: 500 },
    };
    expect(traceStoppedCopy(facts)).toBe(
      'It inspected 2 of 4 runs. 2 runs have no readable History.',
    );
    // The page names the aged-out runs in its own callout, so this one does not say it again.
    expect(traceStoppedCopy(facts, 2)).toBe('It inspected 2 of 4 runs.');
    expect(traceStoppedCopy(facts, 1)).toBe(
      'It inspected 2 of 4 runs. 1 run has no readable History.',
    );
    expect(limitsCanReadFurther(facts)).toBe(false);
    expect(limitsCanReadFurther({ ...facts, notReached: 1 })).toBe(true);
    expect(limitsCanReadFurther({ ...facts, cutOff: 1 })).toBe(true);
  });
});

suite('small rules', () => {
  test('an unknown trace choice reads as the default', () => {
    expect(traceLimitOf('tight')).toBe('tight');
    expect(traceLimitOf('constructor')).toBe('default');
    expect(traceLimitOf(null)).toBe('default');
  });

  test('a workflow id with a quote or backslash is escaped in the Visibility query', () => {
    expect(workflowIdQuery("it's\\a")).toBe("WorkflowId = 'it\\'s\\\\a'");
  });
});

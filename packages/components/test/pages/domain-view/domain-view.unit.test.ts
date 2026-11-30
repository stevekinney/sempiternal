import { describe, expect, test } from 'vitest';
import {
  contractOf,
  contractNames,
} from '../../../src/pages/domain-view/lib/contract.js';
import {
  ageText,
  byAge,
  decidedQuery,
  isWaiting,
  itemOf,
  statusWord,
  typeQuery,
  waitingQuery,
} from '../../../src/pages/domain-view/lib/domain-items.js';
import type { DomainItem } from '../../../src/pages/domain-view/lib/domain-items.js';
import type { DeclaredWorkflow } from '../../../src/pages/domain-view/operations.js';

const payload = (value: unknown) => ({
  metadata: { encoding: btoa('json/plain') },
  data: btoa(JSON.stringify(value)),
});
const run = (workflowId: string) =>
  ({
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'default',
    workflowId,
    runId: '00000000-0000-4000-8000-000000000001',
  }) as never;
const open = { closed: false, status: '', closeTime: undefined };

const declared = (
  messages: { kind: string; name: string }[],
  workflowType = 'approval',
): DeclaredWorkflow =>
  ({ namespace: 'default', workflowType, messages }) as never;

describe('the registered contract', () => {
  const all = [
    { kind: 'query', name: 'decision' },
    { kind: 'signal', name: 'approve' },
    { kind: 'update', name: 'reject' },
  ];
  test('names the query and a signal or an update for each outcome', () => {
    expect(contractOf([declared(all)], 'default', 'approval')).toEqual({
      query: contractNames.query,
      approve: { name: 'approve', kind: 'signal' },
      reject: { name: 'reject', kind: 'update' },
    });
  });
  test('a type the manifest does not declare has none, and neither has one in another namespace', () => {
    expect(contractOf([declared(all)], 'default', 'refund')).toBeUndefined();
    expect(contractOf([declared(all)], 'other', 'approval')).toBeUndefined();
  });
  test('a declaration missing the query or an outcome has none', () => {
    expect(
      contractOf([declared(all.slice(1))], 'default', 'approval'),
    ).toBeUndefined();
    expect(
      contractOf([declared(all.slice(0, 2))], 'default', 'approval'),
    ).toBeUndefined();
  });
  test('a handler of the wrong kind does not count: the outcomes are never queries', () => {
    expect(
      contractOf(
        [
          declared([
            { kind: 'query', name: 'decision' },
            { kind: 'query', name: 'approve' },
            { kind: 'signal', name: 'reject' },
          ]),
        ],
        'default',
        'approval',
      ),
    ).toBeUndefined();
  });
});

describe('the Visibility queries', () => {
  test('ask for the open runs and for the closed runs of one type', () => {
    expect(waitingQuery('approval')).toBe(
      "WorkflowType = 'approval' AND ExecutionStatus = 'Running'",
    );
    expect(decidedQuery('approval')).toBe(
      "WorkflowType = 'approval' AND ExecutionStatus != 'Running'",
    );
    expect(typeQuery('approval')).toBe("WorkflowType = 'approval'");
  });
  test('quote a type that holds a quote or a backslash', () => {
    expect(typeQuery("o'brien\\x")).toBe("WorkflowType = 'o\\'brien\\\\x'");
  });
});

describe('an item', () => {
  test('is read from the answer of the contract query', () => {
    const item = itemOf(
      run('a-1'),
      [
        payload({
          summary: '$20 back to Mina',
          reason: 'Damaged',
          facts: [
            { term: 'Items', definition: '1' },
            { term: 3, definition: 'dropped' },
          ],
          waitingSince: '2026-11-20T21:00:00Z',
        }),
      ],
      open,
    );
    expect(item).toMatchObject({
      id: 'a-1',
      readable: true,
      summary: '$20 back to Mina',
      reason: 'Damaged',
      facts: [{ term: 'Items', definition: '1' }],
      waitingSince: Date.parse('2026-11-20T21:00:00Z'),
      outcome: undefined,
    });
    expect(isWaiting(item)).toBe(true);
  });
  test('whose answer is not an object with a summary is unreadable, and names itself by its id', () => {
    for (const answer of [
      undefined,
      [],
      [payload('text')],
      [payload({ reason: 'no summary' })],
    ]) {
      const item = itemOf(run('a-2'), answer as never, open);
      expect(item.readable).toBe(false);
      expect(item.summary).toBe('a-2');
    }
  });
  test('with an outcome is decided even while its run is open, and a closed run takes the word for how it closed', () => {
    const decided = itemOf(
      run('a-3'),
      [payload({ summary: 's', outcome: 'Approved', decidedBy: 'ops' })],
      open,
    );
    expect(decided).toMatchObject({ outcome: 'Approved', decidedBy: 'ops' });
    expect(isWaiting(decided)).toBe(false);
    const closed = itemOf(run('a-4'), undefined, {
      closed: true,
      status: 'Timed out',
      closeTime: 5,
    });
    expect(closed).toMatchObject({ outcome: 'Timed out', decidedAt: 5 });
    expect(isWaiting(closed)).toBe(false);
  });
  test('is ordered oldest first, with an item that says nothing about its age last', () => {
    const at = (waitingSince: number | undefined) =>
      ({ waitingSince }) as unknown as DomainItem;
    expect(
      [at(undefined), at(30), at(10)].sort(byAge).map((i) => i.waitingSince),
    ).toEqual([10, 30, undefined]);
  });
});

describe('words', () => {
  test('an age is said in minutes, then hours', () => {
    const now = Date.parse('2026-11-20T21:45:00Z');
    expect(ageText(now - 20_000, now)).toBe('under a minute');
    expect(ageText(now - 42 * 60_000, now)).toBe('42 min');
    expect(ageText(now - 120 * 60_000, now)).toBe('2 hr');
    expect(ageText(now - 125 * 60_000, now)).toBe('2 hr 5 min');
  });
  test('a status is capitalised and unhyphenated', () => {
    expect(statusWord('timed-out')).toBe('Timed out');
    expect(statusWord('completed')).toBe('Completed');
  });
});

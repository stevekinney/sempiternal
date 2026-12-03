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

// The messages `approvalWorkflow` declares, as `application.describe` lists them.
const query = {
  kind: 'query',
  name: 'decision',
  inputSchema: { type: 'array', items: [], maxItems: 0 },
  outputSchema: {
    type: 'object',
    properties: {
      version: { type: 'integer' },
      pending: { type: 'boolean' },
      decision: { type: 'string', enum: ['approved', 'rejected'] },
    },
    required: ['version', 'pending'],
  },
};
const decide = {
  kind: 'update',
  name: 'decide',
  inputSchema: {
    type: 'array',
    items: [
      {
        type: 'object',
        properties: {
          version: { type: 'integer' },
          decision: { type: 'string', enum: ['approved', 'rejected'] },
        },
        required: ['version', 'decision'],
      },
    ],
  },
  outputSchema: { type: 'string', enum: ['approved', 'rejected'] },
};
const declared = (messages: object[], workflowType = 'approvalWorkflow') =>
  ({
    namespace: 'default',
    workflowType,
    messages,
  }) as never as DeclaredWorkflow;

describe('the registered contract', () => {
  const all = [query, decide];
  test('names the decision query and the versioned decide update', () => {
    expect(contractOf([declared(all)], 'default', 'approvalWorkflow')).toEqual({
      query: contractNames.query,
      decide: contractNames.decide,
    });
  });
  test('a type the manifest does not declare has none, and neither has one in another namespace', () => {
    expect(contractOf([declared(all)], 'default', 'refund')).toBeUndefined();
    expect(
      contractOf([declared(all)], 'other', 'approvalWorkflow'),
    ).toBeUndefined();
  });
  test('a declaration missing the query or the update has none', () => {
    expect(
      contractOf([declared([decide])], 'default', 'approvalWorkflow'),
    ).toBeUndefined();
    expect(
      contractOf([declared([query])], 'default', 'approvalWorkflow'),
    ).toBeUndefined();
  });
  test('the old approve and reject handlers are not a contract', () => {
    expect(
      contractOf(
        [
          declared([
            query,
            { kind: 'signal', name: 'approve', inputSchema: {} },
            { kind: 'signal', name: 'reject', inputSchema: {} },
          ]),
        ],
        'default',
        'approvalWorkflow',
      ),
    ).toBeUndefined();
  });
  test('a decide that is a signal, or takes no version and decision, does not count', () => {
    expect(
      contractOf(
        [declared([query, { ...decide, kind: 'signal' }])],
        'default',
        'approvalWorkflow',
      ),
    ).toBeUndefined();
    expect(
      contractOf(
        [
          declared([
            query,
            { ...decide, inputSchema: { type: 'array', items: [] } },
          ]),
        ],
        'default',
        'approvalWorkflow',
      ),
    ).toBeUndefined();
    expect(
      contractOf(
        [declared([{ ...query, outputSchema: { type: 'object' } }, decide])],
        'default',
        'approvalWorkflow',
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
    const item = itemOf(run('a-1'), [payload({ version: 3, pending: false })], {
      ...open,
      startTime: 1000,
    });
    expect(item).toMatchObject({
      id: 'a-1',
      readable: true,
      summary: 'a-1',
      version: 3,
      pending: false,
      facts: [{ term: 'Version', definition: '3' }],
      waitingSince: 1000,
      outcome: undefined,
    });
    expect(isWaiting(item)).toBe(true);
  });
  test('whose answer is not a version, a pending flag and an optional decision is unreadable, and names itself by its id', () => {
    for (const answer of [
      undefined,
      [],
      [payload('text')],
      [payload({ pending: false })],
      [payload({ version: 0, pending: false })],
      [payload({ version: 1, pending: 'no' })],
      [payload({ version: 1, pending: false, decision: 'maybe' })],
    ]) {
      const item = itemOf(run('a-2'), answer as never, open);
      expect(item.readable).toBe(false);
      expect(item.summary).toBe('a-2');
    }
  });
  test('with a decision is decided even while its run is open, and a closed run takes the word for how it closed', () => {
    const decided = itemOf(
      run('a-3'),
      [payload({ version: 2, pending: false, decision: 'approved' })],
      open,
    );
    expect(decided).toMatchObject({ outcome: 'Approved' });
    expect(isWaiting(decided)).toBe(false);
    const reserved = itemOf(
      run('a-5'),
      [payload({ version: 1, pending: true })],
      open,
    );
    expect(reserved).toMatchObject({ pending: true, outcome: undefined });
    expect(isWaiting(reserved)).toBe(true);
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

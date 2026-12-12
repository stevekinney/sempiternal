import { describe, expect, test } from 'vitest';
import { approvalMessageNames } from 'sempiternal-web';
import type { ApprovalInspection, ApprovalState } from 'sempiternal-web';
import {
  contractOf,
  contractNames,
} from '../../../src/pages/domain-view/lib/contract.js';
import {
  ageText,
  auditText,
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

const run = (workflowId: string) =>
  ({
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'default',
    workflowId,
    runId: '00000000-0000-4000-8000-000000000001',
  }) as never;
const open = { closed: false, status: '', closeTime: undefined };
const digest = 'c'.repeat(64);

// The messages `approvalWorkflowMessages` declares, as `application.describe` lists them.
const query = {
  kind: 'query',
  name: approvalMessageNames.state,
  inputSchema: { type: 'array', items: [], maxItems: 0 },
  outputSchema: { type: 'object' },
};
const decide = {
  kind: 'update',
  name: approvalMessageNames.decide,
  inputSchema: { type: 'array', items: [{ type: 'object' }] },
  outputSchema: { type: 'object' },
};
const declared = (messages: object[], workflowType = 'deploymentApproval') =>
  ({
    namespace: 'default',
    workflowType,
    messages,
  }) as never as DeclaredWorkflow;

const request: ApprovalState = {
  protocolVersion: '1',
  approvalId: 'deploy-api-42',
  revision: 2,
  actionDigest: digest,
  action: {
    operation: 'deployment.apply',
    target: 'service/api',
    version: '1',
    summary: 'Deploy api:42',
  },
  requestedBy: 'requester',
  expiresAt: Date.parse('2026-11-21T09:00:00Z'),
  status: 'open',
};
const receipt = {
  approvalId: 'deploy-api-42',
  revision: 2,
  actionDigest: digest,
  outcome: 'approved' as const,
  commandId: 'command-1',
  commandDigest: 'd'.repeat(64),
  reviewer: 'alice',
  reason: 'Looks right',
  decidedAt: 5_000,
};
const inspection = (
  state: ApprovalInspection['state'],
  audit: ApprovalInspection['audit'] = [],
): ApprovalInspection => ({
  execution: run('a-1'),
  state,
  audit,
  historyComplete: true,
});

describe('the registered contract', () => {
  const all = [query, decide];
  test('names the approval state Query and decide Update', () => {
    expect(
      contractOf([declared(all)], 'default', 'deploymentApproval'),
    ).toEqual({
      query: contractNames.state,
      decide: contractNames.decide,
    });
  });
  test('a type the manifest does not declare has none, and neither has one in another namespace', () => {
    expect(contractOf([declared(all)], 'default', 'refund')).toBeUndefined();
    expect(
      contractOf([declared(all)], 'other', 'deploymentApproval'),
    ).toBeUndefined();
  });
  test('a declaration missing the Query or the Update has none', () => {
    expect(
      contractOf([declared([decide])], 'default', 'deploymentApproval'),
    ).toBeUndefined();
    expect(
      contractOf([declared([query])], 'default', 'deploymentApproval'),
    ).toBeUndefined();
  });
  test('a `decision` Query and `decide` Update, and a decide that is a Signal, are not the contract', () => {
    expect(
      contractOf(
        [
          declared([
            { ...query, name: 'decision' },
            { ...decide, name: 'decide' },
          ]),
        ],
        'default',
        'deploymentApproval',
      ),
    ).toBeUndefined();
    expect(
      contractOf(
        [declared([query, { ...decide, kind: 'signal' }])],
        'default',
        'deploymentApproval',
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
  test('is read from the open request: its action, revision, requester and expiry', () => {
    const item = itemOf(
      run('a-1'),
      inspection({ state: 'available', value: request }),
      { ...open, startTime: 1000 },
    );
    expect(item).toMatchObject({
      id: 'a-1',
      readable: true,
      summary: 'Deploy api:42',
      status: 'open',
      binding: {
        approvalId: 'deploy-api-42',
        revision: 2,
        actionDigest: digest,
      },
      waitingSince: 1000,
      expiresAt: request.expiresAt,
      outcome: undefined,
    });
    expect(item.facts).toEqual([
      { term: 'Operation', definition: 'deployment.apply' },
      { term: 'Target', definition: 'service/api' },
      { term: 'Revision', definition: '2' },
      { term: 'Requested by', definition: 'requester' },
      { term: 'Expires', definition: 'Nov 21, 09:00 UTC' },
    ]);
    expect(isWaiting(item)).toBe(true);
  });
  test('without a summary is named by its operation and target', () => {
    const { summary: _summary, ...action } = request.action;
    const item = itemOf(
      run('a-1'),
      inspection({ state: 'available', value: { ...request, action } }),
      open,
    );
    expect(item.summary).toBe('deployment.apply on service/api');
  });
  test('that could not be read is unreadable, names itself by its id and still waits', () => {
    for (const read of [
      undefined,
      inspection({ state: 'unavailable', code: 'UNAVAILABLE' }),
    ]) {
      const item = itemOf(run('a-2'), read, open);
      expect(item).toMatchObject({
        readable: false,
        summary: 'a-2',
        binding: undefined,
      });
      expect(isWaiting(item)).toBe(true);
    }
  });
  test('that was decided leaves the queue while its run is open, with the reviewer and reason of its receipt', () => {
    const decided = itemOf(
      run('a-3'),
      inspection({
        state: 'available',
        value: { ...request, status: 'decided', decision: receipt },
      }),
      open,
    );
    expect(decided).toMatchObject({
      status: 'decided',
      outcome: 'Approved',
      reviewer: 'alice',
      reason: 'Looks right',
      commandId: 'command-1',
      decidedAt: 5_000,
      binding: undefined,
    });
    expect(isWaiting(decided)).toBe(false);
  });
  test('of a closed run whose state is gone is read from the receipt History recorded', () => {
    const closed = itemOf(
      run('a-4'),
      inspection({ state: 'unavailable', code: 'UNAVAILABLE' }, [
        {
          kind: 'decision-completed',
          eventId: '10',
          updateId: 'command-1.' + 'd'.repeat(64),
          receipt: { ...receipt, outcome: 'rejected' },
        },
      ]),
      { closed: true, status: 'Completed', closeTime: 9_000 },
    );
    expect(closed).toMatchObject({
      readable: true,
      status: 'decided',
      outcome: 'Rejected',
      reviewer: 'alice',
      decidedAt: 5_000,
    });
    expect(isWaiting(closed)).toBe(false);
  });
  test('takes the current request from its state, not an earlier receipt in History', () => {
    const earlier = {
      kind: 'decision-completed' as const,
      eventId: '10',
      receipt: { ...receipt, approvalId: 'deploy-api-41', reviewer: 'dana' },
    };
    const later = {
      kind: 'decision-completed' as const,
      eventId: '20',
      receipt: { ...receipt, outcome: 'rejected' as const, reviewer: 'sam' },
    };
    const canceled = itemOf(
      run('a-8'),
      inspection(
        {
          state: 'available',
          value: { ...request, status: 'canceled', cancellationReason: 'Gone' },
        },
        [earlier],
      ),
      open,
    );
    expect(canceled).toMatchObject({
      outcome: 'Canceled',
      reviewer: undefined,
      reason: 'Gone',
    });
    const recovered = itemOf(
      run('a-9'),
      inspection({ state: 'unavailable', code: 'UNAVAILABLE' }, [
        earlier,
        later,
      ]),
      { closed: true, status: 'Completed', closeTime: 9_000 },
    );
    expect(recovered).toMatchObject({ outcome: 'Rejected', reviewer: 'sam' });
  });
  test('that expired or was withdrawn says so, and a closed run with nothing readable takes the word for how it closed', () => {
    const expired = itemOf(
      run('a-5'),
      inspection({
        state: 'available',
        value: { ...request, status: 'expired', closedAt: 7_000 },
      }),
      open,
    );
    expect(expired).toMatchObject({ outcome: 'Expired', decidedAt: 7_000 });
    expect(isWaiting(expired)).toBe(false);
    const withdrawn = itemOf(
      run('a-6'),
      inspection({
        state: 'available',
        value: {
          ...request,
          status: 'canceled',
          cancellationReason: 'Superseded',
        },
      }),
      { closed: true, status: 'Completed', closeTime: 8_000 },
    );
    expect(withdrawn).toMatchObject({
      outcome: 'Canceled',
      reason: 'Superseded',
      decidedAt: 8_000,
    });
    const timedOut = itemOf(run('a-7'), undefined, {
      closed: true,
      status: 'Timed out',
      closeTime: 5,
    });
    expect(timedOut).toMatchObject({ outcome: 'Timed out', decidedAt: 5 });
    expect(isWaiting(timedOut)).toBe(false);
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
  test('an audit entry says what happened and who did it', () => {
    expect(
      auditText({
        kind: 'requested',
        eventId: '1',
        principal: { type: 'identity', name: 'requester' },
      }),
    ).toBe('Requested by requester');
    expect(
      auditText({
        kind: 'decision-completed',
        eventId: '10',
        receipt,
      }),
    ).toBe('Approved by alice, recorded');
    expect(
      auditText({
        kind: 'decision-completed',
        eventId: '11',
        failureType: 'StaleRevision',
      }),
    ).toBe('Decision refused: StaleRevision');
    expect(auditText({ kind: 'cancellation-requested', eventId: '12' })).toBe(
      'Cancellation requested',
    );
    expect(
      auditText({
        kind: 'closed',
        eventId: '13',
        eventType: 'workflow-execution-timed-out',
      }),
    ).toBe('Run timed out');
  });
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

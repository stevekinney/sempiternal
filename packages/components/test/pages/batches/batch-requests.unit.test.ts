import { describe, expect, test } from 'vitest';
import {
  operationsPerSecond,
  selectionQuery,
  startRequest,
  stopRequest,
  suggestedJobId,
} from '../../../src/pages/batches/lib/batch-requests.js';
import {
  describedBatch,
  handledText,
  operationOf,
  stateWord,
  utcStamp,
  verdictOf,
} from '../../../src/pages/batches/lib/batch-facts.js';

describe('the requests', () => {
  test('a start names a query target, trims it and the reason, and asks for the fixed rate', () => {
    expect(
      startRequest({
        namespace: 'default',
        jobId: 'terminate-orphans',
        reason: '  Cleaning up  ',
        query: "  WorkflowType = 'order'  ",
        action: 'terminate',
      }),
    ).toEqual({
      operation: 'batch.start',
      input: {
        namespace: 'default',
        jobId: 'terminate-orphans',
        reason: 'Cleaning up',
        target: { type: 'query', query: "WorkflowType = 'order'" },
        action: 'terminate',
        maxOperationsPerSecond: operationsPerSecond,
      },
    });
  });

  test('a signal start carries the trimmed signal name, and no other operation carries one', () => {
    const base = {
      namespace: 'default',
      jobId: 'signal-reprice',
      reason: 'Reprice',
      query: "ExecutionStatus = 'Running'",
    };
    expect(
      startRequest({ ...base, action: 'signal', signalName: ' reprice ' })
        .input,
    ).toMatchObject({ action: 'signal', signal: { name: 'reprice' } });
    expect(
      startRequest({ ...base, action: 'cancel', signalName: 'reprice' }).input,
    ).not.toHaveProperty('signal');
  });

  test('a stop names the job and says where it came from', () => {
    const request = stopRequest({ namespace: 'default', jobId: 'job' });
    expect(request.operation).toBe('batch.stop');
    expect(request.input.reason).toContain('Temporal UI');
  });

  test('the job id is suggested from the operation and the reason, and is a slug', () => {
    expect(suggestedJobId('cancel', 'Orders stuck behind the outage')).toBe(
      'cancel-orders-stuck-behind-the-outage',
    );
    expect(suggestedJobId('terminate', '')).toBe('terminate');
    expect(suggestedJobId('terminate', '  !!  ')).toBe('terminate');
    expect(
      suggestedJobId('terminate', 'x'.repeat(100)).length,
    ).toBeLessThanOrEqual('terminate-'.length + 40);
  });

  test('runs selected in Executions become the open runs of those workflow ids, quoted exactly', () => {
    expect(selectionQuery(['orders/2026/11', "it's", '100% sure'])).toBe(
      "WorkflowId IN ('orders/2026/11', 'it\\'s', '100% sure') AND ExecutionStatus = 'Running'",
    );
  });
});

describe('what a batch says about itself', () => {
  test('a state reads as a word, and an unknown one is said to be unknown', () => {
    expect(stateWord('running')).toBe('Running');
    expect(stateWord('completed')).toBe('Completed');
    expect(stateWord('failed')).toBe('Failed');
    expect(stateWord('unspecified')).toBe('Unknown');
    expect(stateWord('unknown')).toBe('Unknown');
  });

  test('the operation is read from its number or its name, and left out when Temporal named none', () => {
    expect(operationOf({ operationType: 1 })).toBe('Terminate');
    expect(operationOf({ operationType: 2 })).toBe('Cancel');
    expect(operationOf({ operationType: 'BATCH_OPERATION_TYPE_SIGNAL' })).toBe(
      'Signal',
    );
    // A current server sends the renamed values, which read as the same words.
    expect(operationOf({ operationType: 13 })).toBe('Terminate');
    expect(operationOf({ operationType: 15 })).toBe('Signal');
    expect(operationOf({ operationType: 10 })).toBe('Terminate activities');
    expect(
      operationOf({ operationType: 'BATCH_OPERATION_TYPE_TERMINATE_WORKFLOW' }),
    ).toBe('Terminate');
    expect(
      operationOf({
        operationType: 'BATCH_OPERATION_TYPE_UPDATE_WORKFLOW_EXECUTION_OPTIONS',
      }),
    ).toBe('Update options');
    expect(
      operationOf({ operationType: 'BATCH_OPERATION_TYPE_UNSPECIFIED' }),
    ).toBeUndefined();
    expect(operationOf({})).toBeUndefined();
    expect(operationOf(undefined)).toBeUndefined();
  });

  test('a time reads in UTC without the zone, which the page says once', () => {
    expect(
      utcStamp({
        seconds: String(Date.parse('2026-11-20T21:36:00Z') / 1000),
        nanos: 0,
      }),
    ).toBe('Nov 20, 21:36');
    expect(utcStamp(undefined)).toBeUndefined();
  });

  test('a finished job has a verdict, red when anything failed and green when nothing did, and a running one has none', () => {
    expect(verdictOf('Completed', 0)).toEqual({
      level: 'optimum',
      label: 'No failures',
    });
    expect(verdictOf('Completed', 3)).toEqual({
      level: 'high',
      label: '3 failed',
    });
    // A job that failed with no failed runs counted has no verdict, so it never reads "No failures"
    // beside its Failed badge.
    expect(verdictOf('Failed', 0)).toBeUndefined();
    expect(verdictOf('Failed', 2)).toEqual({
      level: 'high',
      label: '2 failed',
    });
    expect(verdictOf('Running', 1)).toBeUndefined();
    expect(verdictOf('Stopping', 1)).toBeUndefined();
  });

  test('a description reads its counts, target, identity and reason', () => {
    const facts = describedBatch({
      jobId: 'job',
      state: 'running',
      stateCode: 1,
      totalOperationCount: '60',
      completeOperationCount: '40',
      failureOperationCount: '1',
      target: { type: 'query', query: "WorkflowType = 'order'" },
      observation: {
        operationType: 1,
        identity: 'oncall@host-3',
        reason: 'Stuck',
        startTime: {
          seconds: String(Date.parse('2026-11-20T21:36:00Z') / 1000),
          nanos: 0,
        },
      },
    });
    expect(facts.state).toBe('Running');
    expect(facts.operation).toBe('Terminate');
    expect(handledText(facts.progress)).toBe('41 of 60');
    expect(facts.progress.failed).toBe(1);
    expect(facts.startedBy).toBe('oncall@host-3');
    expect(facts.reason).toBe('Stuck');
    expect(facts.startedAt).toBe('Nov 20, 21:36');
    expect(facts.closedAt).toBeUndefined();
  });
});

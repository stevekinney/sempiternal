import { describe, expect, test } from 'vitest';
import {
  answerEnvelope,
  collectOperations,
  namespaceListHandler,
  type Envelope,
} from '../../tests/support/gateway-stub.js';

const request = (operation: string, input: unknown = {}): Envelope => ({
  version: 1,
  operation,
  context: { connectionId: 'local', authorizationKey: 'k' },
  input,
});

describe('gateway stub', () => {
  test('finds the operations sempiternal-web exports', () => {
    const operations = collectOperations();
    expect(operations.has('namespace.list')).toBe(true);
    expect(operations.has('workflow.count')).toBe(true);
    expect(operations.size).toBeGreaterThan(100);
  });

  test('answers a valid stub with a success envelope', async () => {
    const answer = await answerEnvelope(
      request('namespace.list'),
      namespaceListHandler(['default']),
    );
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ ok: true });
  });

  test('throws when a stubbed response fails its operation output schema', async () => {
    await expect(
      answerEnvelope(request('namespace.list'), {
        'namespace.list': () => ({ data: { entries: 'not a list' } }),
      }),
    ).rejects.toThrow(/breaks its output schema/);
  });

  test('throws when a stubbed error breaks the protocol failure schema', async () => {
    await expect(
      answerEnvelope(request('namespace.list'), {
        'namespace.list': () => ({
          error: {
            code: 'NOT_A_CODE' as never,
            message: 'x',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        }),
      }),
    ).rejects.toThrow(/failure schema/);
  });

  test('answers a valid typed failure with its HTTP status', async () => {
    const answer = await answerEnvelope(request('namespace.list'), {
      'namespace.list': () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'no',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    });
    expect(answer.status).toBe(403);
  });

  test('throws for an operation that is unknown or has no stub', async () => {
    await expect(answerEnvelope(request('nope.nope'), {})).rejects.toThrow(
      /not a sempiternal-web operation/,
    );
    await expect(answerEnvelope(request('namespace.list'), {})).rejects.toThrow(
      /No stub is registered/,
    );
  });
});

import { beforeEach, expect, test } from 'vitest';
import { TemporalOperationError } from 'sempiternal-web';
import { recordDirectCommand } from '../../src/resources/direct-dispatch.svelte.js';
import { tabCommandHistory } from '../../src/resources/tab-command-history.svelte.js';

const scope = { connectionId: 'local', namespace: 'default' };

beforeEach(() => tabCommandHistory.clear());

test('a direct command is recorded as pending and then as succeeded', async () => {
  let during: string | undefined;
  await recordDirectCommand(scope, 'cluster.remove', async () => {
    during = tabCommandHistory.commands[0]?.status;
    return {};
  });
  expect(during).toBe('pending');
  expect(tabCommandHistory.commands).toHaveLength(1);
  expect(tabCommandHistory.commands[0]).toMatchObject({
    operation: 'cluster.remove',
    connectionId: 'local',
    status: 'success',
  });
});

test('a direct command with an unknown outcome stays in the journal as an error', async () => {
  await expect(
    recordDirectCommand(scope, 'cluster.remove', async () => {
      throw new TemporalOperationError({
        code: 'UNKNOWN_OUTCOME',
        operationId: 'cluster.remove',
        message: 'unknown',
        retry: 'reconcile-first',
        outcome: 'unknown',
      });
    }),
  ).rejects.toBeInstanceOf(TemporalOperationError);
  expect(tabCommandHistory.commands[0]).toMatchObject({
    status: 'error',
    error: { code: 'UNKNOWN_OUTCOME', outcome: 'unknown' },
  });
});

import assert from 'node:assert/strict';
import type { Client } from '@temporalio/client';
import {
  appendHistory,
  emptyHistory,
  workflowOperations,
} from 'temporal-web-core';
import { fixtureTransport } from './workflow-assertions.ts';

export async function verifyStress(
  client: Client,
  namespace: string,
  taskQueue: string,
  prefix: string,
) {
  const operation = workflowOperations;
  const transport = fixtureTransport(client, namespace);
  const work = await client.workflow.start('manyHistoryEvents', {
    workflowId: `${prefix}-large-history`,
    taskQueue,
    args: [360],
    workflowExecutionTimeout: '30s',
  });
  assert.equal(await work.result(), 360);
  const execution = {
    kind: 'workflow-execution' as const,
    connectionId: 'fixture',
    namespace,
    workflowId: work.workflowId,
    runId: work.firstExecutionRunId,
  };
  let index = emptyHistory(execution);
  let count = 0;
  let pages = 0;
  const retention = 128;
  do {
    const page = await transport.execute(operation.history, {
      execution,
      pageSize: 50,
      cursor: index.cursor,
    });
    assert.ok(page.cursor === undefined || page.cursor !== index.cursor);
    count += page.entries.length;
    pages++;
    assert.ok(pages <= 100);
    index = appendHistory(index, page, retention);
    assert.ok(index.events.length <= retention);
    assert.deepEqual(index.gaps, []);
  } while (index.cursor);
  assert.equal(index.truncated, true);
  assert.ok(count > 1000);
  return { execution, count, pages, retention };
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import {
  payloadSchema,
  referenceKey,
  wireRecordSchema,
  workflowOperations,
} from 'temporal-gateway';
import type { WireRecord } from 'temporal-gateway';
import { interpretPayload } from 'temporal-gateway/codecs';
import { operationErrorMatches, until } from './environment.ts';
import { fixtureTransport } from './workflow-assertions.ts';

export async function verifyVisibilitySearch(
  client: Client,
  namespace: string,
  prefix: string,
) {
  const transport = fixtureTransport(client, namespace);
  const workflowPrefix = `${prefix}-visibility-`;
  const clause = `WorkflowId STARTS_WITH '${workflowPrefix}'`;
  const fields = {
    ToolkitTEXT: 'quarterly planning',
    ToolkitKEYWORD: 'édition "quoted"',
    ToolkitINT: 42,
    ToolkitDOUBLE: 2.5,
    ToolkitBOOL: true,
    ToolkitDATETIME: '2025-03-09T16:00:00Z',
    ToolkitKEYWORD_LIST: ["l'été", 'autumn'],
  } satisfies WireRecord;
  const start = async (name: string, searchAttributes?: WireRecord) =>
    (
      await transport.execute(workflowOperations.start, {
        namespace,
        taskQueue: `${prefix}-visibility-offline`,
        workflowId: `${workflowPrefix}${name}`,
        workflowType: 'probeWorkflow',
        executionTimeout: { seconds: '90', nanos: 0 },
        arguments: { encoding: 'application', values: [name] },
        requestId: randomUUID(),
        searchAttributes,
      })
    ).execution;
  const typed = await start('typed', fields);
  const absent = await Promise.all([start('absent-one'), start('absent-two')]);
  const owned = [typed, ...absent];
  const search = (
    query: string,
    pageSize?: number,
    cursor?: string,
    signal?: AbortSignal,
  ) =>
    transport.execute(
      workflowOperations.search,
      { criteria: { namespace, query }, pageSize, cursor },
      { signal },
    );
  const count = (query: string, signal?: AbortSignal) =>
    transport.execute(
      workflowOperations.count,
      { criteria: { namespace, query } },
      { signal },
    );
  await until(
    'all owned Visibility fixtures indexed',
    (signal) => count(clause, signal),
    (result) => result.count === '3',
  );

  const emptyQuery = `WorkflowId = '${workflowPrefix}missing'`;
  assert.deepEqual((await search(emptyQuery, 2)).entries, []);
  assert.equal((await search(emptyQuery, 2)).cursor, undefined);
  const emptyCount = await count(emptyQuery);
  assert.equal(emptyCount.count, '0');
  assert.deepEqual(emptyCount.groups, []);
  const grouped = await count(`${clause} GROUP BY ExecutionStatus`);
  assert.equal(grouped.count, '3');
  assert.equal(
    grouped.groups.reduce((sum, group) => sum + BigInt(group.count), 0n),
    3n,
  );
  assert.ok(grouped.groups.every((group) => group.groupValues.length === 1));
  await assert.rejects(
    search('WorkflowId = '),
    operationErrorMatches('INVALID_INPUT'),
  );

  async function paginate(query: string) {
    const pageLengths: number[] = [];
    const references: string[] = [];
    const tokens = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await search(query, 2, cursor);
      pageLengths.push(page.entries.length);
      references.push(
        ...page.entries.map(({ execution }) => referenceKey(execution)),
      );
      cursor = page.cursor;
      if (cursor) {
        assert.ok(
          !tokens.has(cursor),
          'Visibility repeated a continuation token',
        );
        assert.ok(
          tokens.size < 3,
          'Visibility returned too many pages for the owned fixture',
        );
        tokens.add(cursor);
      }
    } while (cursor);
    assert.equal(new Set(references).size, references.length);
    return { pageLengths, references };
  }
  const onlyMissing = `${clause} AND ToolkitKEYWORD IS NULL`;
  const exactPage = await paginate(onlyMissing);
  assert.deepEqual(exactPage.pageLengths, [2, 0]);
  assert.equal((await count(onlyMissing)).count, '2');
  assert.deepEqual(
    exactPage.references.sort(),
    absent.map(referenceKey).sort(),
  );

  const multiple = await paginate(clause);
  assert.deepEqual(
    multiple.pageLengths.filter((length) => length > 0),
    [2, 1],
  );
  assert.deepEqual(multiple.references.sort(), owned.map(referenceKey).sort());

  const embeddedQuotes = `${clause} AND ToolkitKEYWORD = 'édition "quoted"'`;
  const nativeQuoted = await client.connection.withDeadline(
    Date.now() + 10_000,
    () =>
      client.workflowService.listWorkflowExecutions({
        namespace,
        query: embeddedQuotes,
      }),
  );
  const toolkitQuoted = await search(embeddedQuotes);
  assert.deepEqual(
    toolkitQuoted.entries.map(({ execution }) => execution.runId),
    nativeQuoted.executions.map((entry) => entry.execution?.runId),
  );

  const predicates = [
    "ToolkitTEXT = 'planning'",
    `ToolkitKEYWORD STARTS_WITH "édition"`,
    'ToolkitINT = 42',
    'ToolkitDOUBLE > 2.25 AND ToolkitDOUBLE < 2.75',
    'ToolkitBOOL = true',
    "ToolkitDATETIME BETWEEN '2025-03-09T15:00:00Z' AND '2025-03-09T17:00:00Z'",
    "ToolkitKEYWORD_LIST = 'autumn'",
  ];
  for (const predicate of predicates) {
    const matched = await search(`${clause} AND (${predicate})`);
    assert.deepEqual(
      matched.entries.map(({ execution }) => execution),
      [typed],
      predicate,
    );
    assert.equal(
      (await count(`${clause} AND (${predicate})`)).count,
      '1',
      predicate,
    );
  }
  const [item] = (await search(`WorkflowId = '${typed.workflowId}'`)).entries;
  assert.ok(item);
  const indexed = wireRecordSchema.parse(
    wireRecordSchema.parse(item.observation.searchAttributes).indexedFields,
  );
  for (const [field, expected] of Object.entries(fields)) {
    const interpreted = interpretPayload(payloadSchema.parse(indexed[field]));
    assert.equal(interpreted.state, 'interpreted', field);
    if (interpreted.state === 'interpreted') {
      if (field === 'ToolkitDATETIME')
        assert.equal(
          Date.parse(String(interpreted.value)),
          Date.parse(String(expected)),
        );
      else assert.deepEqual(interpreted.value, expected, field);
    }
  }

  await transport.execute(workflowOperations.terminate, {
    execution: typed,
    reason: 'owned Visibility status change',
  });
  await until(
    'terminated Workflow indexed by Visibility',
    (signal) =>
      search(
        `${clause} AND ExecutionStatus = 'Terminated'`,
        2,
        undefined,
        signal,
      ),
    (result) =>
      result.entries.some(({ execution }) => execution.runId === typed.runId),
  );
  const remaining = await paginate(`${clause} AND ExecutionStatus = 'Running'`);
  assert.deepEqual(
    remaining.references.sort(),
    absent.map(referenceKey).sort(),
  );
  await Promise.all(
    absent.map((execution) =>
      transport.execute(workflowOperations.terminate, {
        execution,
        reason: 'owned Visibility fixture complete',
      }),
    ),
  );

  return {
    executions: owned,
    exactPageLengths: exactPage.pageLengths,
    multiplePageLengths: multiple.pageLengths,
    matchedTypes: Object.keys(fields),
    convergedStatus: 'Terminated',
    embeddedQuoteMatches: nativeQuoted.executions.length,
  };
}

import assert from 'node:assert/strict';
import {
  historyCorpusCaptureOperation,
  verifyReplayCorpus,
  workflowOperations,
} from 'sempiternal-web';
import type {
  OperationInput,
  ReplayCorpus,
  WorkflowExecution,
} from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import { replayCorpus } from 'sempiternal-web/server/replay';

type Input = OperationInput<typeof historyCorpusCaptureOperation>;
type Invoke = (operation: string, input: Input) => Promise<unknown>;

export async function verifyReplayCorpusParity(
  first: WorkflowExecution,
  second: WorkflowExecution,
  {
    web,
    cli,
    tool,
    executor,
    request,
  }: {
    web: Invoke;
    cli: Invoke;
    tool: Invoke;
    executor: OperationExecutor;
    request: RequestContext;
  },
) {
  const operation = historyCorpusCaptureOperation.descriptor.id;
  const input = {
    namespace: first.namespace,
    runs: [second, first].map(({ workflowId, runId }) => ({
      workflowId,
      runId,
    })),
  };
  const read = (value: unknown) =>
    verifyReplayCorpus(
      z.object({ ok: z.literal(true), data: z.unknown() }).parse(value).data,
    );
  const expected = await read(await web(operation, input));
  const preserved = (corpus: ReplayCorpus) => ({
    selection: corpus.selection,
    entries: corpus.entries.map((entry) => {
      assert.equal(entry.state, 'captured');
      const { execution, metadata, history, source } = entry.history;
      return { execution, metadata, history, source };
    }),
  });
  assert.deepEqual(
    preserved(expected).entries.map(({ execution }) => execution.runId),
    [second.runId, first.runId],
  );
  for (const invoke of [
    cli,
    tool,
    (id: string, input: Input) =>
      executor.execute(id, input, request.scope, request),
  ]) {
    assert.deepEqual(
      preserved(await read(await invoke(operation, input))),
      preserved(expected),
    );
  }

  const denied = await read(
    await executor.execute(operation, input, request.scope, {
      ...request,
      authorize: ({ operation, resource }) =>
        operation.id === workflowOperations.exportHistory.descriptor.id &&
        resource.kind === 'workflow-execution' &&
        resource.runId === first.runId
          ? 'forbidden'
          : 'allowed',
    }),
  );
  assert.deepEqual(denied.entries[1], {
    state: 'unavailable',
    execution: first,
    code: 'FORBIDDEN',
    reason: 'export',
  });
  await assert.rejects(replayCorpus(denied, {}), /unavailable Histories/);
  await assert.rejects(
    verifyReplayCorpus({
      ...expected,
      entries: expected.entries.slice().reverse(),
    }),
    /checksum/,
  );
  const tampered = structuredClone(expected);
  assert.equal(tampered.entries[0]?.state, 'captured');
  tampered.entries[0].history.history.events[0]!.eventType = 99;
  await assert.rejects(verifyReplayCorpus(tampered), /checksum/);
}

import proto from '@temporalio/proto';
import type { ReplayWorkerOptions } from '@temporalio/worker';
import { verifyReplayCorpus } from '../replay-corpus.js';
import { encodedHistorySchema } from '../replay.js';
import { inspectHistoryEvent, isHistoryClose } from '../history-events.js';
import type { EncodedHistory, ReplayReport } from '../replay.js';

export type ReplayInput = { name: string; history: unknown };

const { History } = proto.temporal.api.history.v1;
function decodeHistory(input: EncodedHistory) {
  const events = input.history.events;
  if (
    !events.every((event, index) => event.eventId === String(index + 1)) ||
    inspectHistoryEvent(events[0]!).type !== 'workflow-execution-started' ||
    !isHistoryClose(inspectHistoryEvent(events.at(-1)!))
  )
    throw new Error(
      'Expected consecutive event IDs from the Workflow start through the terminal event.',
    );
  return History.fromObject(input.history);
}

/** Replay a batch of encoded Histories against the supplied SDK Worker configuration. */
export async function replayHistories(
  inputs: Iterable<ReplayInput> | AsyncIterable<ReplayInput>,
  options: ReplayWorkerOptions,
): Promise<ReplayReport> {
  const { Worker } = await import('@temporalio/worker');
  const results: ReplayReport['results'] = [];
  let pending:
    Extract<ReplayReport['results'][number], { status: 'passed' }> | undefined;
  async function* histories() {
    for await (const { name, history } of inputs) {
      if (!name) throw new TypeError('Replay inputs require a name.');
      let input: EncodedHistory;
      let decoded: ReturnType<typeof decodeHistory>;
      try {
        input = encodedHistorySchema.parse(history);
        decoded = decodeHistory(input);
      } catch {
        results.push({
          name,
          status: 'invalid-history',
          message:
            'Expected a complete encoded History export with consecutive event IDs and a terminal event.',
        });
        continue;
      }
      const { execution, metadata } = input;
      pending = { name, execution, metadata, status: 'passed' };
      yield { workflowId: execution.workflowId, history: decoded };
    }
  }
  for await (const replay of Worker.runReplayHistories(options, histories())) {
    if (!pending || replay.workflowId !== pending.execution.workflowId)
      throw new Error(
        'The replay Worker returned an unexpected Workflow result.',
      );
    results.push(
      replay.error
        ? {
            ...pending,
            status:
              replay.error.name === 'DeterminismViolationError'
                ? 'nondeterministic'
                : 'replay-error',
            message: replay.error.message,
          }
        : pending,
    );
    pending = undefined;
  }
  if (pending)
    throw new Error('The replay Worker exited before returning a result.');
  return { version: 1, results };
}

/** Verify and replay a complete frozen corpus offline against a candidate bundle. */
export async function replayCorpus(
  corpus: unknown,
  options: ReplayWorkerOptions,
): Promise<ReplayReport> {
  const verified = await verifyReplayCorpus(corpus);
  const inputs = verified.entries.map((entry): ReplayInput => {
    if (entry.state !== 'captured')
      throw new Error('Replay corpus contains unavailable Histories.');
    const { workflowId, runId } = entry.history.execution;
    return { name: `${workflowId}/${runId}`, history: entry.history };
  });
  return {
    ...(await replayHistories(inputs, options)),
    corpusSha256: verified.sha256,
  };
}

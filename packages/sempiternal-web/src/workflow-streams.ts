import { z } from 'zod';
import { defineOperation } from './operation.js';
import type { OperationTransport, ResumableSubscription } from './operation.js';
import { canceled, TemporalOperationError } from './protocol.js';
import {
  connectionContextSchema,
  referenceKey,
  workflowExecutionSchema,
} from './references.js';
import type { WorkflowExecution } from './references.js';
import { payloadSchema } from './wire.js';

const offset = z.int().nonnegative();
const topic = z.string().min(1).max(256);
const topics = z.array(topic).max(64);
const target = z.strictObject({ execution: workflowExecutionSchema });
const streamItem = z.strictObject({ topic, offset, payload: payloadSchema });
const streamPoll = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('items'),
    items: z.array(streamItem).max(25_000),
    nextOffset: offset,
    moreReady: z.boolean(),
    retainedFrom: offset.optional(),
  }),
  z.strictObject({ state: z.literal('truncated') }),
  z.strictObject({ state: z.literal('draining') }),
  z.strictObject({
    state: z.literal('closed'),
    nextExecution: workflowExecutionSchema.optional(),
  }),
]);
const cursorSchema = target.extend({
  scope: connectionContextSchema,
  topics,
  offset,
  pollId: z.uuid(),
});
export type WorkflowStreamCursor = z.infer<typeof cursorSchema>;
export type WorkflowStreamFrame = z.infer<typeof streamPoll> & {
  cursor: WorkflowStreamCursor;
};

/** Explicit observation operations for workloads with Workflow Streams registered. */
export const workflowStreamOperations = {
  offset: defineOperation({
    id: 'workflow-stream.offset',
    requiresWorker: true,
    family: 'workflow-stream',
    behavior: 'read',
    input: target,
    output: z.strictObject({ offset }),
    reference: ({ execution }) => execution,
  }),
  poll: defineOperation({
    id: 'workflow-stream.poll',
    requiresWorker: true,
    family: 'workflow-stream',
    behavior: 'observation',
    idempotency: 'update-id',
    input: target.extend({ topics, offset, pollId: z.uuid() }),
    output: streamPoll,
    reference: ({ execution }) => execution,
  }),
};

/** Consume ordered batches on demand. Persist the returned cursor after applying a batch. */
export function createWorkflowStreamSubscription(
  transport: OperationTransport,
  execution: WorkflowExecution,
  selectedTopics: readonly string[] = [],
): ResumableSubscription<WorkflowStreamCursor, WorkflowStreamFrame> & {
  start: () => WorkflowStreamCursor;
} {
  const initial = {
    execution: workflowExecutionSchema.parse(execution),
    scope: connectionContextSchema.parse(transport.context),
    topics: [...new Set(topics.parse(selectedTopics))].sort(),
    offset: 0,
  };
  const start = () =>
    cursorSchema.parse({ ...initial, pollId: crypto.randomUUID() });
  const id = workflowStreamOperations.poll.descriptor.id;
  const fail = (code: 'FORBIDDEN' | 'INVALID_INPUT', message: string) =>
    new TemporalOperationError({
      operationId: id,
      code,
      message,
      retry: 'do-not-retry',
      outcome: 'not-dispatched',
    });
  function checkScope(scope: WorkflowStreamCursor['scope']) {
    if (
      scope.connectionId !== initial.scope.connectionId ||
      scope.authorizationKey !== initial.scope.authorizationKey
    )
      throw fail(
        'FORBIDDEN',
        'Workflow stream cursor belongs to a different authorization context.',
      );
  }
  return {
    start,
    async *observe(savedCursor, { signal }) {
      const parsed = cursorSchema.safeParse(savedCursor ?? start());
      if (!parsed.success)
        throw fail('INVALID_INPUT', 'Invalid Workflow stream cursor.');
      let cursor = parsed.data;
      checkScope(cursor.scope);
      if (
        referenceKey(cursor.execution) !== referenceKey(initial.execution) ||
        JSON.stringify(cursor.topics) !== JSON.stringify(initial.topics)
      )
        throw fail(
          'INVALID_INPUT',
          'Workflow stream cursor belongs to a different run or topic selection.',
        );
      while (true) {
        if (signal.aborted) throw canceled(id);
        checkScope(transport.context);
        const frame = await transport.execute(
          workflowStreamOperations.poll,
          {
            execution: cursor.execution,
            topics: cursor.topics,
            offset: cursor.offset,
            pollId: cursor.pollId,
          },
          { signal },
        );
        if (signal.aborted) throw canceled(id);
        checkScope(transport.context);
        if (frame.state === 'items') {
          cursor = {
            ...cursor,
            offset: frame.nextOffset,
            pollId: crypto.randomUUID(),
          };
        }
        yield { ...frame, cursor: cursorSchema.parse(cursor) };
        if (frame.state !== 'items') return;
      }
    },
  };
}

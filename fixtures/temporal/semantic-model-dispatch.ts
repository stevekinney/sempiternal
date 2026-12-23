import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { activityInfo } from '@temporalio/activity';
import {
  createNativeSemanticProducer,
  nativeSemanticModelDispatchIdentity,
  type SemanticEvent,
  type SemanticEventV2,
} from 'sempiternal-web/server';
import type { ModelCall } from './semantic-model-provider.ts';

export type SchemaVersion = 1 | 2;
type Usage = { inputTokens: number; outputTokens: number };
export type Dispatch = NonNullable<
  ReturnType<typeof nativeSemanticModelDispatchIdentity>
>;
/** What a host records about a successful request, so it can report it again. */
export type Receipt = { dispatch: Dispatch; usage: Usage };

/** Report one dispatch through the producer for a schema version. Absent usage is unknown. */
export function createModelReporter(
  schema: SchemaVersion,
  accept: (event: SemanticEvent | SemanticEventV2) => boolean,
) {
  const first = createNativeSemanticProducer({ capture: 'metadata', accept });
  const second = createNativeSemanticProducer({
    capture: 'metadata',
    receiverVersions: [2],
    accept,
    onDowngrade: () => assert.fail('the receiver reads revision 2'),
    onLoss: () => assert.fail('the receiver reads revision 2'),
  });
  return (
    dispatch: Dispatch,
    outcome: 'started' | 'succeeded' | 'failed',
    usage?: Usage,
  ) => {
    const envelope = {
      kind: 'model',
      identity: dispatch.identity,
      observationId: dispatch.dispatchId,
      phase: outcome === 'started' ? 'provisional' : 'committed',
    } as const;
    const observation = {
      provider: 'fixture',
      model: 'fixture-model',
      outcome,
    };
    if (schema === 1) {
      return first.observe({
        ...envelope,
        observation: { ...observation, ...usage },
      });
    }
    const count = (tokens: number | undefined) =>
      tokens === undefined
        ? ({ source: 'unknown' } as const)
        : ({ source: 'provider-reported', tokens } as const);
    return second.observe({
      ...envelope,
      observation: {
        ...observation,
        billing: 'api-key',
        purpose: 'model-inference',
        senderClaim: { runtime: 'local' },
        usage: {
          inputTokens: count(usage?.inputTokens),
          outputTokens: count(usage?.outputTokens),
          cachedInputTokens: count(undefined),
          reasoningTokens: count(undefined),
        },
      },
    });
  };
}

export type ModelReporter = ReturnType<typeof createModelReporter>;

/**
 * Make one streamed provider request from an Activity and report it. The dispatch key is made
 * here, immediately before the request, so work that fails earlier reports nothing.
 */
export async function callModel(options: {
  provider: { url: string; apiKey: string };
  report: ModelReporter;
  call: ModelCall;
  prompt: string;
  /** Runs after the provider answers and before anything is reported. */
  answered?(): Promise<void> | void;
  /** Runs after the provisional event is reported. */
  started?(): void;
}): Promise<Receipt> {
  const dispatch = nativeSemanticModelDispatchIdentity(
    'fixture',
    activityInfo(),
    { callKey: options.call, dispatchKey: randomUUID() },
  );
  assert.ok(dispatch);
  let usage: Usage | undefined;
  try {
    const response = await fetch(options.provider.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.provider.apiKey}` },
      body: JSON.stringify({ call: options.call, prompt: options.prompt }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    assert.ok(response.ok && response.body);
    await options.answered?.();
    let buffered = '';
    for await (const text of response.body.pipeThrough(
      new TextDecoderStream(),
    )) {
      const lines = (buffered + text).split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        const message = JSON.parse(line) as Usage & { type: string };
        if (message.type === 'done') {
          const { inputTokens, outputTokens } = message;
          usage = { inputTokens, outputTokens };
        } else {
          options.report(dispatch, 'started');
          options.started?.();
        }
      }
    }
    assert.ok(usage);
  } catch {
    options.report(dispatch, 'failed');
    throw new Error('fixture model stream failed');
  }
  options.report(dispatch, 'succeeded', usage);
  return { dispatch, usage };
}

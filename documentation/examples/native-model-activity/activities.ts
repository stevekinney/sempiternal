import { randomUUID } from 'node:crypto';
import {
  activityInfo,
  ApplicationFailure,
  cancellationSignal,
  CancelledFailure,
  heartbeat,
} from '@temporalio/activity';
import {
  createNativeSemanticProducer,
  nativeSemanticModelDispatchIdentity,
  type SemanticEvent,
  type SemanticEventV2,
} from 'sempiternal-web/server';

type ModelAccount = { endpoint: string; secretRef: string };

export function createModelActivities(options: {
  accounts: ReadonlyMap<string, ModelAccount>;
  resolveKey(secretRef: string): string | undefined;
  acceptObservation?(event: SemanticEvent): boolean;
  /** For a receiver that reads revision 2, which states what boundary the call met. */
  acceptRevisionTwo?(event: SemanticEventV2): boolean;
}) {
  const producer = createNativeSemanticProducer(
    options.acceptObservation
      ? { capture: 'metadata', accept: options.acceptObservation }
      : undefined,
  );
  const { acceptRevisionTwo } = options;
  const revisionTwo = acceptRevisionTwo
    ? createNativeSemanticProducer({
        capture: 'metadata',
        receiverVersions: [2],
        accept: (event) => acceptRevisionTwo(event as SemanticEventV2),
        onDowngrade() {},
        onLoss() {},
      })
    : undefined;

  return {
    async invokeModel(
      accountRef: string,
      operationId: string,
      fixtureInput: 'hello',
    ): Promise<string> {
      const account = options.accounts.get(accountRef);
      if (!account) {
        throw ApplicationFailure.nonRetryable(
          'Model account is not configured.',
          'UnknownModelAccount',
        );
      }
      let apiKey: string | undefined;
      try {
        apiKey = options.resolveKey(account.secretRef);
      } catch {
        throw ApplicationFailure.nonRetryable(
          'Model key could not be resolved.',
          'ModelKeyResolutionFailed',
        );
      }
      if (!apiKey) {
        throw ApplicationFailure.nonRetryable(
          'Model key is missing.',
          'MissingModelKey',
        );
      }
      if (fixtureInput !== 'hello') {
        throw ApplicationFailure.nonRetryable(
          'Invalid fixture input.',
          'InvalidModelFixtureInput',
        );
      }

      const cancellation = cancellationSignal();
      if (cancellation.aborted)
        throw new CancelledFailure('Model Activity canceled.');
      const timeout = AbortSignal.timeout(5_000);
      const dispatch =
        options.acceptObservation || acceptRevisionTwo
          ? nativeSemanticModelDispatchIdentity('local-demo', activityInfo(), {
              callKey: operationId,
              dispatchKey: randomUUID(),
            })
          : undefined;

      heartbeat();
      const heartbeatTimer = setInterval(() => heartbeat(), 250);
      try {
        const response = await fetch(account.endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ input: fixtureInput }),
          redirect: 'error',
          signal: AbortSignal.any([cancellation, timeout]),
        });
        const receipt = response.headers.get('x-fixture-receipt');
        await response.body?.cancel();
        if (
          !response.ok ||
          !receipt ||
          !/^receipt_[0-9a-f]{32}$/.test(receipt)
        ) {
          throw new Error('Invalid fixture response.');
        }
        if (dispatch) {
          const event = {
            kind: 'model',
            identity: dispatch.identity,
            observationId: dispatch.dispatchId,
          } as const;
          const observation = {
            provider: 'loopback',
            model: 'fixture-model',
            outcome: 'succeeded',
          } as const;
          producer.observe({ ...event, observation });
          // No gateway claim: this Activity called the provider with its own key.
          const unknown = { source: 'unknown' } as const;
          revisionTwo?.observe({
            ...event,
            observation: {
              ...observation,
              billing: 'api-key',
              purpose: 'model-inference',
              senderClaim: { runtime: 'customer-managed' },
              usage: {
                inputTokens: unknown,
                outputTokens: unknown,
                cachedInputTokens: unknown,
                reasoningTokens: unknown,
              },
            },
          });
        }
        return receipt;
      } catch {
        if (cancellation.aborted)
          throw new CancelledFailure('Model Activity canceled.');
        if (timeout.aborted) {
          throw ApplicationFailure.nonRetryable(
            'Model request timed out.',
            'ModelRequestTimedOut',
          );
        }
        throw ApplicationFailure.nonRetryable(
          'Model request failed.',
          'ModelRequestFailed',
        );
      } finally {
        clearInterval(heartbeatTimer);
      }
    },
  };
}

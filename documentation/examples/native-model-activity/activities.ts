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
} from 'sempiternal-web/server';

type ModelAccount = { endpoint: string; secretRef: string };

export function createModelActivities(options: {
  accounts: ReadonlyMap<string, ModelAccount>;
  resolveKey(secretRef: string): string | undefined;
  acceptObservation?(event: SemanticEvent): boolean;
}) {
  const producer = createNativeSemanticProducer(
    options.acceptObservation
      ? { capture: 'metadata', accept: options.acceptObservation }
      : undefined,
  );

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
      const dispatch = options.acceptObservation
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
          producer.observe({
            kind: 'model',
            identity: dispatch.identity,
            observationId: dispatch.dispatchId,
            observation: {
              provider: 'loopback',
              model: 'fixture-model',
              outcome: 'succeeded',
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

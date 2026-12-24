/**
 * The plan Activity of the native example with a Corvidae Operative agent in place of the direct
 * request. The account, the host policy, the billing selection and the Workflow are the native
 * example's own.
 */
import { randomUUID } from 'node:crypto';
import {
  activityInfo,
  cancellationSignal,
  CancelledFailure,
  heartbeat,
} from '@temporalio/activity';
import { createAgent } from '@lostgradient/operative';
import {
  createOpenAIResponsesConnection,
  OpenAIConnectionError,
} from '@lostgradient/operative-openai/connection';
import type { AdmissionReason } from '@lostgradient/model-connections';
import {
  createNativeSemanticProducer,
  nativeSemanticModelDispatchIdentity,
  type SemanticEventV2,
} from 'sempiternal-web/server';
import {
  admissionFailure,
  dispatchFailure,
  failure,
  type SubscriptionConnection,
  type SubscriptionReference,
} from '../native-model-activity/subscription.ts';

type ModelObservation = Extract<
  SemanticEventV2,
  { kind: 'model' }
>['observation'];

function throwIfCanceled() {
  if (cancellationSignal().aborted)
    throw new CancelledFailure('Plan model Activity canceled.');
}

export function createOperativeSubscriptionActivities(options: {
  /** The connection ID your operator tools use for this Temporal cluster. */
  temporalConnectionId: string;
  connections: ReadonlyMap<string, SubscriptionConnection>;
  /** A receiver that reads revision 2 events. */
  acceptObservation?(event: SemanticEventV2): boolean;
}) {
  const { acceptObservation } = options;
  const producer = acceptObservation
    ? createNativeSemanticProducer({
        capture: 'metadata',
        receiverVersions: [2],
        accept: (event) => acceptObservation(event as SemanticEventV2),
        onDowngrade() {},
        onLoss() {},
      })
    : undefined;

  return {
    // The native example's Activity name, so that its Workflow runs unchanged.
    async invokeSubscriptionModel(
      reference: SubscriptionReference,
      operationId: string,
      fixtureInput: 'hello',
    ): Promise<string> {
      const connection = options.connections.get(reference?.connectionId);
      if (!connection) {
        throw failure(
          'UnknownModelAccount',
          'Model account is not configured.',
          'unknown-connection',
        );
      }
      if (fixtureInput !== 'hello') {
        throw failure(
          'ModelAdmissionRefused',
          'The call was refused before any request.',
          'invalid-input',
        );
      }
      throwIfCanceled();
      const descriptor = connection.descriptor();
      const dispatch = nativeSemanticModelDispatchIdentity(
        options.temporalConnectionId,
        activityInfo(),
        { callKey: operationId, dispatchKey: randomUUID() },
      );
      const observe = (outcome: ModelObservation['outcome']) => {
        if (!dispatch) return;
        const unknown = { source: 'unknown' } as const;
        producer?.observe({
          kind: 'model',
          identity: dispatch.identity,
          observationId: dispatch.dispatchId,
          phase: outcome === 'started' ? 'provisional' : 'committed',
          observation: {
            provider: 'openai',
            model: connection.model,
            outcome,
            billing: 'plan',
            purpose: 'model-inference',
            connection: {
              scope: descriptor.workspace,
              id: reference.connectionId,
            },
            senderClaim: { runtime: 'local' },
            usage: {
              inputTokens: unknown,
              outputTokens: unknown,
              cachedInputTokens: unknown,
              reasoningTokens: unknown,
            },
          },
        });
      };

      const cancellation = cancellationSignal();
      // Aborting the run records no failure, so it is only for a call that has not sent yet.
      // After the send, aborting the request leaves the outcome unknown and spends the selection.
      const beforeSend = new AbortController();
      let sent = false;
      const abandon = () => {
        if (!sent) beforeSend.abort();
      };
      cancellation.addEventListener('abort', abandon);

      // Operative records a denial by the second admission as a provider failure and drops its
      // reason, so the reason is kept here.
      let denial: AdmissionReason | 'admitted' | 'provider-failure' | undefined;

      // Operative admits the call, and admits it again just before each request.
      const provider = createOpenAIResponsesConnection({
        admission: {
          ...connection.admission,
          async admit(supplied, request) {
            const admitted = await connection.admission.admit(
              supplied,
              request,
            );
            if (!admitted.ok) denial = admitted.record.reason;
            return admitted;
          },
        },
        // The reference's revision replaces the stored one, so admission judges whether it is stale.
        connection: { ...descriptor, revision: reference.revision },
        request: {
          principal: descriptor.ownerId,
          workspace: descriptor.workspace,
          deployment: descriptor.audience,
          operation: descriptor.purpose,
          workload: 'interactive',
          environment: 'user-installation',
          mode: 'plan',
          billing: 'plan',
          selectionId: reference.selectionId,
        },
        planBaseURL: connection.baseURL,
        fetch(input, init) {
          // The only point after the final admission: nothing before this was sent.
          sent = true;
          observe('started');
          return fetch(input, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.any([
              cancellation,
              AbortSignal.timeout(20_000),
              ...(init?.signal ? [init.signal] : []),
            ]),
          });
        },
      });
      // One step, and no tools, retry or semantic events: one request, and one producer.
      const agent = createAgent({
        generate: provider.generate({ model: connection.model }),
        maximumSteps: 1,
      });

      heartbeat();
      const heartbeatTimer = setInterval(() => heartbeat(), 250);
      try {
        const run = agent.run(fixtureInput, { signal: beforeSend.signal });
        // A rejected run says nothing about the request, and its error stays here.
        const result = await run.result().catch(() => {
          throw dispatchFailure('uncertain-completion');
        });
        const completed =
          result.finishReason !== 'error' && result.finishReason !== 'aborted';
        // Operative's errors can carry model text: read codes from them and rethrow none.
        const cause = (result.error as { cause?: unknown } | undefined)?.cause;
        const refusal =
          cause instanceof OpenAIConnectionError ? cause : undefined;
        if (sent) {
          if (completed) observe('succeeded');
          else if (refusal?.failure !== 'uncertain-completion')
            observe('failed');
        }
        throwIfCanceled();
        // The provider exposes no response ID, so this is the agent run's ID.
        if (completed) return run.id;
        // A change between the two admissions fails as the same change before them does.
        if (denial) throw await admissionFailure(connection, denial);
        if (refusal?.failure) throw dispatchFailure(refusal.failure);
        if (refusal) {
          throw await admissionFailure(
            connection,
            refusal.reason as AdmissionReason,
          );
        }
        // The provider answered and the model's response was not usable, such as a refusal.
        throw dispatchFailure('transient');
      } finally {
        clearInterval(heartbeatTimer);
        cancellation.removeEventListener('abort', abandon);
      }
    },
  };
}

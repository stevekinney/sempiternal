/**
 * Opt-in mediated inference: the Worker asks a model gateway you configure, not the provider.
 * The gateway protocol and the way a receipt is authenticated belong to your host, behind
 * `GatewayRequester` and `verifyReceipt`. This example defines neither.
 */
import { createHash } from 'node:crypto';
import {
  activityInfo,
  ApplicationFailure,
  cancellationSignal,
  CancelledFailure,
  heartbeat,
} from '@temporalio/activity';
import {
  createNativeSemanticProducer,
  nativeSemanticActivityIdentity,
  type SemanticEventV2,
} from 'sempiternal-web/server';

type ModelObservation = Extract<
  SemanticEventV2,
  { kind: 'model' }
>['observation'];

/** An opaque name for a gateway or a connection to one. */
export type GatewayReference = { scope: string; id: string };

/** Worker configuration. A Workflow names it by account reference and sees none of it. */
export type MediatedModelAccount = {
  connection: GatewayReference;
  gateway: GatewayReference;
  endpoint: string;
  secretRef: string;
  provider: string;
  model: string;
  billing: ModelObservation['billing'];
};

export type GatewayLookup = {
  endpoint: string;
  credential: string;
  requestKey: string;
  connection: GatewayReference;
  /** Aborts on Temporal cancellation and on the request deadline. */
  signal: AbortSignal;
};

export interface GatewayRequester {
  /**
   * Answer `sent: false` only when the gateway cannot have received anything, such as a
   * refused connection. Throw for every other failure: the outcome is then unknown.
   */
  dispatch(
    request: GatewayLookup & { input: string },
  ): Promise<{ sent: false } | { sent: true; receipt: unknown }>;
  /** Read the receipt for a key without dispatching anything. */
  lookUp(request: GatewayLookup): Promise<unknown>;
}

/** What an authenticated receipt states. Nothing outside it is believed. */
export type VerifiedGatewayReceipt = {
  gateway: GatewayReference;
  requestKey: string;
  connection: GatewayReference;
  outcome: 'succeeded' | 'failed' | 'denied';
  /** An opaque record ID, with no run of 40 or more identifier characters. */
  recordId: string;
  usage?: ModelObservation['usage'];
  charge?: ModelObservation['charge'];
};

export type MediatedModelResult =
  | {
      status: 'succeeded' | 'failed';
      verdict: 'verified';
      gateway: GatewayReference;
      requestKey: string;
      recordId: string;
    }
  | { status: 'unresolved'; verdict: 'unverified' };

const unresolved = { status: 'unresolved', verdict: 'unverified' } as const;
const unknownCount = { source: 'unknown' } as const;
const unknownUsage = {
  inputTokens: unknownCount,
  outputTokens: unknownCount,
  cachedInputTokens: unknownCount,
  reasoningTokens: unknownCount,
};

function sameReference(left: GatewayReference, right: GatewayReference) {
  return left?.scope === right.scope && left.id === right.id;
}

function refuse(type: string, message: string) {
  return ApplicationFailure.nonRetryable(message, type);
}

function throwIfCanceled() {
  if (cancellationSignal().aborted)
    throw new CancelledFailure('Mediated model Activity canceled.');
}

export function createMediatedModelActivities(options: {
  /** The connection ID your operator tools use for this Temporal cluster. */
  temporalConnectionId: string;
  accounts: ReadonlyMap<string, MediatedModelAccount>;
  requester: GatewayRequester;
  /** Authenticate a raw receipt. Return nothing when it does not authenticate. */
  verifyReceipt(
    receipt: unknown,
  ):
    | VerifiedGatewayReceipt
    | undefined
    | Promise<VerifiedGatewayReceipt | undefined>;
  resolveGatewayCredential(secretRef: string): string | undefined;
  /** Resolve request contents on the Worker, so that they stay out of History. */
  resolveInput(inputRef: string): string | undefined;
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

  /** Everything both Activities must agree on. Nothing here contacts the gateway. */
  function bind(accountRef: string, operationId: string) {
    const account = options.accounts.get(accountRef);
    if (!account)
      throw refuse('UnknownModelAccount', 'Model account is not configured.');
    const info = activityInfo();
    const identity = nativeSemanticActivityIdentity(
      options.temporalConnectionId,
      info,
    );
    if (!identity?.execution || !identity.operation || !identity.attempt) {
      throw refuse(
        'ModelExecutionRequired',
        'Mediated model calls need a Workflow Execution.',
      );
    }
    let credential: string | undefined;
    try {
      credential = options.resolveGatewayCredential(account.secretRef);
    } catch {
      // The resolver's error may name the secret.
    }
    if (!credential) {
      throw refuse(
        'GatewayCredentialUnavailable',
        'Gateway credential is unavailable.',
      );
    }
    const { workflowId, runId } = identity.execution.reference;
    const requestKey = createHash('sha256')
      .update(
        JSON.stringify([
          accountRef,
          info.namespace,
          workflowId,
          runId,
          operationId,
        ]),
      )
      .digest('hex');
    return {
      account,
      requestKey,
      // Both Activities describe one operation with one dispatch attempt.
      identity: {
        ...identity,
        operation: {
          ...identity.operation,
          id: requestKey,
          name: 'mediated-model',
        },
        attempt: { ...identity.attempt, id: `${requestKey}:1` },
      },
      request: () => ({
        endpoint: account.endpoint,
        credential,
        requestKey,
        connection: { ...account.connection },
        signal: AbortSignal.any([
          cancellationSignal(),
          AbortSignal.timeout(5_000),
        ]),
      }),
    };
  }

  type Binding = ReturnType<typeof bind>;

  function observe(
    { account, identity, requestKey }: Binding,
    outcome: ModelObservation['outcome'],
    receipt?: VerifiedGatewayReceipt,
  ) {
    producer?.observe({
      kind: 'model',
      identity,
      observationId: requestKey,
      phase: outcome === 'started' ? 'provisional' : 'committed',
      observation: {
        provider: account.provider,
        model: account.model,
        outcome,
        billing: account.billing,
        purpose: 'model-inference',
        connection: account.connection,
        // A claim by this Worker. A receiver that did not authenticate it as the
        // gateway must read the gateway name as unverified.
        senderClaim: {
          runtime: 'customer-managed',
          ...(receipt && {
            enforcement: { boundary: 'gateway', gateway: account.gateway },
          }),
        },
        usage: receipt?.usage ?? unknownUsage,
        charge: receipt?.charge,
        evidence: receipt && [
          {
            kind: 'gateway-record',
            reference: { scope: account.gateway.scope, id: receipt.recordId },
          },
        ],
      },
    });
  }

  /** The receipt, only if it authenticates and belongs to this call. */
  async function verify(binding: Binding, raw: unknown) {
    if (raw === undefined) return;
    try {
      const receipt = await options.verifyReceipt(raw);
      if (
        receipt &&
        sameReference(receipt.gateway, binding.account.gateway) &&
        sameReference(receipt.connection, binding.account.connection) &&
        receipt.requestKey === binding.requestKey &&
        ['succeeded', 'failed', 'denied'].includes(receipt.outcome) &&
        typeof receipt.recordId === 'string'
      ) {
        return receipt;
      }
    } catch {
      // A receipt that cannot be checked is not evidence.
    }
  }

  function settle(
    binding: Binding,
    receipt: VerifiedGatewayReceipt,
  ): MediatedModelResult {
    const { outcome, recordId } = receipt;
    observe(binding, outcome === 'succeeded' ? 'succeeded' : 'failed', receipt);
    if (outcome === 'denied')
      throw refuse('ModelGatewayDenied', 'The gateway denied the request.');
    return {
      status: outcome,
      verdict: 'verified',
      gateway: { ...binding.account.gateway },
      requestKey: binding.requestKey,
      recordId,
    };
  }

  return {
    /**
     * It reports cancellation only while nothing has been sent. From the dispatch on it
     * answers `unresolved` instead, so the Workflow knows to look the call up.
     */
    async dispatchMediatedModel(
      accountRef: string,
      operationId: string,
      inputRef: string,
    ): Promise<MediatedModelResult> {
      const binding = bind(accountRef, operationId);
      let input: string | undefined;
      try {
        input = options.resolveInput(inputRef);
      } catch {
        // The resolver's error may repeat the input.
      }
      if (input === undefined)
        throw refuse('ModelInputUnavailable', 'Model input is unavailable.');

      throwIfCanceled();
      observe(binding, 'started');
      heartbeat();
      const heartbeatTimer = setInterval(() => heartbeat(), 250);
      try {
        let response: Awaited<ReturnType<GatewayRequester['dispatch']>>;
        try {
          response = await options.requester.dispatch({
            ...binding.request(),
            input,
          });
        } catch {
          // The gateway may have admitted the request. Only a lookup can tell.
          return unresolved;
        }
        if (!response.sent) {
          observe(binding, 'failed');
          throw refuse(
            'ModelGatewayUnavailable',
            'The gateway is unavailable and received nothing.',
          );
        }
        const receipt = await verify(binding, response.receipt);
        return receipt ? settle(binding, receipt) : unresolved;
      } finally {
        clearInterval(heartbeatTimer);
      }
    },

    /** Read-only. It fails, to be retried, until a receipt verifies. */
    async lookUpMediatedReceipt(
      accountRef: string,
      operationId: string,
    ): Promise<MediatedModelResult> {
      const binding = bind(accountRef, operationId);
      let raw: unknown;
      try {
        raw = await options.requester.lookUp(binding.request());
      } catch {
        throwIfCanceled();
      }
      const receipt = await verify(binding, raw);
      if (receipt) return settle(binding, receipt);
      throw ApplicationFailure.create({
        type: 'ModelReceiptNotFound',
        message: 'No verified receipt yet.',
      });
    },
  };
}

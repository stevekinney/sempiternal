/**
 * Opt-in plan inference: a native Temporal Activity that calls OpenAI's Responses API on a
 * person's ChatGPT plan. Sign-in, renewal and account selection stay on the Worker. The host
 * policy here is an in-memory example, and one Worker process owns each connection.
 */
import { randomUUID } from 'node:crypto';
import {
  activityInfo,
  ApplicationFailure,
  cancellationSignal,
  CancelledFailure,
  heartbeat,
} from '@temporalio/activity';
import {
  createChatgptAccount,
  type ChatgptAccountOptions,
} from '@lostgradient/chatgpt-sign-in';
import {
  createProviderAdmission,
  ProviderFailure,
  type AdmissionReason,
  type AdmissionSnapshot,
  type BillingSelection,
  type ModelConnection,
  type ProviderCapability,
  type ProviderFailureCode,
} from '@lostgradient/model-connections';
import {
  createChatgptAccountBridge,
  createMemoryAccountEpoch,
} from '@lostgradient/model-connections/chatgpt-account';
import {
  createNativeSemanticProducer,
  nativeSemanticModelDispatchIdentity,
  type SemanticEventV2,
} from 'sempiternal-web/server';

type ModelObservation = Extract<
  SemanticEventV2,
  { kind: 'model' }
>['observation'];

/** What a Workflow carries: names only. The Worker holds everything they stand for. */
export type SubscriptionReference = {
  connectionId: string;
  revision: number;
  selectionId: string;
};

export type SubscriptionCallStatus =
  { status: 'running' } | { status: 'paused'; reason: string };

const principal = 'local-user';
const installation = 'local-installation';
const operation = 'model-inference';

const capability: ProviderCapability = {
  provider: 'openai',
  provenance:
    'OpenAI developer documentation, ChatGPT plan usage in your open-source app',
  deployments: ['user-installation'],
  workloads: ['interactive'],
  grants: [],
  billing: ['plan'],
  modes: ['plan'],
};

/**
 * The host's ordering of selections and its failure record. Both belong to the principal and
 * workspace, not to one connection, so every connection of a Worker shares one ledger. A real
 * host keeps it durably.
 */
export function createSelectionLedger() {
  return { generation: 0, blockedThroughGeneration: 0 };
}

/**
 * One person's ChatGPT account, the connection that uses it and the host policy over both. A
 * real host supplies the sign-in ports and keeps the policy in durable storage.
 */
export function createSubscriptionConnection(options: {
  /** Shared by every connection of this Worker. */
  ledger: ReturnType<typeof createSelectionLedger>;
  /** Short and configured. An event reference refuses 40 or more identifier characters. */
  connectionId: string;
  baseURL: string;
  model: string;
  /** The issuer transport, the loopback listener and the credential store. */
  signIn: Pick<
    ChatgptAccountOptions,
    'store' | 'fetch' | 'listen' | 'now' | 'wait'
  >;
}) {
  const { ledger, connectionId, baseURL, model } = options;
  const scope = { owner: principal, installation };
  let descriptor: ModelConnection = {
    version: 1,
    id: connectionId,
    workspace: installation,
    owner: 'user',
    ownerId: principal,
    audience: installation,
    runtime: 'local',
    auth: 'plan',
    billing: 'plan',
    purpose: 'model-inference',
    reference: 'chatgpt-account',
    revision: 1,
  };
  const bridge = createChatgptAccountBridge({
    scope,
    epoch: createMemoryAccountEpoch(),
    facts: async () => ({ revoked: false, deploymentAvailable: true }),
    connection: async () => descriptor,
    // This example discovers no models, so it has no catalog to drop.
    invalidate() {},
    discoveryScope: { workspace: installation, principal, connectionId },
  });
  const account = createChatgptAccount({
    ...options.signIn,
    applicationName: 'Sempiternal plan example',
    scope,
    authority: bridge.authority,
    notify: bridge.notify,
  });

  // This connection's records. A real host keeps them durably too.
  let selection: BillingSelection | null = null;
  let suspended = false;

  const admission = createProviderAdmission({
    authority: bridge.connectionAuthority(),
    admission: bridge.admissionAuthority(account, {
      lookup: async (): Promise<AdmissionSnapshot> => ({
        capability,
        environment: 'user-installation',
        grants: [],
        principalRestriction: {},
        installationRestriction: suspended ? { modes: [] } : {},
        selection,
        // The bridge lays the signed-in account over this.
        accountId: '',
        workload: 'interactive',
        generation: ledger.generation,
        blockedThroughGeneration: ledger.blockedThroughGeneration,
      }),
    }),
    failures: {
      // Spends every selection that exists now, on every connection, so only a
      // new one is admitted.
      async recordFailure() {
        ledger.blockedThroughGeneration = ledger.generation;
      },
    },
    readCredential: async (reference) =>
      reference === descriptor.reference ? account.accessToken() : null,
  });

  return {
    account,
    bridge,
    admission,
    baseURL,
    model,
    descriptor: () => descriptor,
    /** Record the person's choice to pay for this connection with the signed-in plan. */
    async select(): Promise<SubscriptionReference> {
      await bridge.settled();
      const { accountId } = await account.active();
      if (accountId === undefined)
        throw new Error('Sign in before choosing the plan.');
      const selectionId = randomUUID();
      selection = {
        selectionId,
        connectionId,
        mode: 'plan',
        billing: 'plan',
        accountId,
        generation: ++ledger.generation,
      };
      return { connectionId, revision: descriptor.revision, selectionId };
    },
    /** The host's own restriction. It refuses calls until it is lifted. */
    suspend(value: boolean) {
      suspended = value;
    },
    /** Any change to the connection makes earlier references stale. */
    revise() {
      descriptor = { ...descriptor, revision: descriptor.revision + 1 };
    },
  };
}

export type SubscriptionConnection = ReturnType<
  typeof createSubscriptionConnection
>;

const quotaExhausted = 'subscription_sharing_usage_limit_exceeded';
/** Far more than the one short answer this example asks for. */
const streamLimit = 1_000_000;

/** The error code of a provider body or stream event, if it states one. */
function errorCode(value: unknown): unknown {
  const body = value as {
    code?: unknown;
    error?: { code?: unknown };
    response?: { error?: { code?: unknown } };
  } | null;
  return body?.response?.error?.code ?? body?.error?.code ?? body?.code;
}

function providerRefusal(status: number, code: unknown) {
  if (status === 429 && code === quotaExhausted)
    return new ProviderFailure('quota-exhausted');
  if (status === 401) return new ProviderFailure('reauthorize');
  if (status === 403) return new ProviderFailure('operation-denied');
  return new ProviderFailure('transient');
}

/** The response ID of a completed stream. The output text is read past and never kept. */
async function readResponseId(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      // Ending without a terminal event is a lost response: the outcome is unknown.
      if (done) throw new Error('The response ended early.');
      received += value.byteLength;
      if (received > streamLimit) throw new Error('The response is too large.');
      buffered += decoder.decode(value, { stream: true });
      const blocks = buffered.split(/\r?\n\r?\n/);
      buffered = blocks.pop()!;
      for (const block of blocks) {
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data || data === '[DONE]') continue;
        const event = JSON.parse(data) as {
          type?: unknown;
          response?: { id?: unknown };
        };
        if (event.type === 'response.completed') {
          const id = event.response?.id;
          if (typeof id !== 'string' || !/^resp_[A-Za-z0-9_-]{1,128}$/.test(id))
            throw new Error('The response has no usable ID.');
          return id;
        }
        if (
          event.type === 'response.failed' ||
          event.type === 'response.incomplete' ||
          event.type === 'error'
        ) {
          throw new ProviderFailure(
            errorCode(event) === quotaExhausted
              ? 'quota-exhausted'
              : 'transient',
          );
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function requestResponse(request: {
  baseURL: string;
  token: string;
  model: string;
  input: string;
  signal: AbortSignal;
}) {
  const response = await fetch(`${request.baseURL}/responses`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${request.token}`,
      'content-type': 'application/json',
    },
    // Plan usage requires an array input, `store: false` and `stream: true`.
    body: JSON.stringify({
      model: request.model,
      input: [{ role: 'user', content: request.input }],
      store: false,
      stream: true,
    }),
    redirect: 'error',
    signal: request.signal,
  });
  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      // The status alone already states the refusal.
    }
    throw providerRefusal(response.status, errorCode(body));
  }
  if (!response.body) throw new Error('The response has no body.');
  return readResponseId(response.body);
}

/** Every failure is final, carries fixed text and one fixed reason, and has no cause. */
export function failure(type: string, message: string, reason: string) {
  return ApplicationFailure.create({
    type,
    message,
    nonRetryable: true,
    details: [reason],
  });
}

export function dispatchFailure(code: ProviderFailureCode) {
  switch (code) {
    case 'reauthorize':
      return failure(
        'ModelReauthorizationRequired',
        'Sign in again to use the plan.',
        code,
      );
    case 'quota-exhausted':
      return failure(
        'ModelQuotaExhausted',
        'The plan has no usage left.',
        code,
      );
    case 'uncertain-completion':
      return failure(
        'ModelOutcomeUnknown',
        'The model call may or may not have completed.',
        code,
      );
    default:
      return failure(
        'ModelRequestFailed',
        'The provider did not complete the request.',
        code,
      );
  }
}

export async function admissionFailure(
  { account }: SubscriptionConnection,
  reason: AdmissionReason | 'admitted' | 'provider-failure',
) {
  const refused = (detail: string = reason) =>
    failure(
      'ModelAdmissionRefused',
      'The call was refused before any request.',
      detail,
    );
  switch (reason) {
    case 'stale-revision':
      return failure(
        'ModelConnectionStale',
        'The connection has changed.',
        reason,
      );
    case 'account-changed':
      return failure(
        'ModelAccountChanged',
        'A different account is signed in.',
        reason,
      );
    case 'restricted-by-installation':
      return failure(
        'ModelPermissionSuspended',
        'Permission to use the plan is suspended.',
        reason,
      );
    case 'missing-evidence':
    case 'credential-unavailable': {
      // Both can mean a signed-out or expired account. Only the account can say.
      let view = await account.active();
      if (view.reason === 'epoch_changed') view = await account.active();
      if (view.state === 'signed-in') {
        return reason === 'credential-unavailable'
          ? failure(
              'ModelAuthorizationUnavailable',
              'The sign-in could not be renewed.',
              view.state,
            )
          : refused(view.state);
      }
      if (view.state === 'unavailable') return refused(view.state);
      return failure(
        'ModelReauthorizationRequired',
        'Sign in again to use the plan.',
        view.state,
      );
    }
    default:
      return refused();
  }
}

function throwIfCanceled() {
  if (cancellationSignal().aborted)
    throw new CancelledFailure('Plan model Activity canceled.');
}

export function createSubscriptionActivities(options: {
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
            connection: { scope: installation, id: reference.connectionId },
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

      heartbeat();
      const heartbeatTimer = setInterval(() => heartbeat(), 250);
      try {
        const cancellation = cancellationSignal();
        // Admission runs here, immediately before the request. The reference's revision
        // replaces the stored one, so that admission judges whether it is stale.
        const result = await connection.admission.dispatch(
          { ...connection.descriptor(), revision: reference.revision },
          {
            principal,
            workspace: installation,
            deployment: installation,
            operation,
            workload: 'interactive',
            environment: 'user-installation',
            mode: 'plan',
            billing: 'plan',
            selectionId: reference.selectionId,
          },
          async (handle) => {
            // Nothing is sent for a call canceled while it was being admitted.
            if (cancellation.aborted) return undefined;
            observe('started');
            return requestResponse({
              baseURL: connection.baseURL,
              token: handle.reveal()!,
              model: connection.model,
              input: fixtureInput,
              signal: AbortSignal.any([
                cancellation,
                AbortSignal.timeout(20_000),
              ]),
            });
          },
        );
        const code = result.record.failure;
        if (result.ok) {
          if (result.value !== undefined) observe('succeeded');
        } else if (code && code !== 'uncertain-completion') {
          observe('failed');
        }
        // `dispatch` reports a cancellation as a provider failure.
        throwIfCanceled();
        if (result.ok) return result.value!;
        throw code
          ? dispatchFailure(code)
          : await admissionFailure(connection, result.record.reason);
      } finally {
        clearInterval(heartbeatTimer);
      }
    },
  };
}

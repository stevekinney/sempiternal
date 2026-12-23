import type {
  WorkerConnectionReference,
  WorkerRefusalReason,
} from '@lostgradient/backchannel/worker-contracts';
import { ApplicationFailure } from '@temporalio/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  abortable,
  currentWorkerAttempt,
  customerAttemptAuthority,
  type CustomerAttemptAuthority,
  type TemporalWorkerAttempt,
} from './customer-worker.js';

/** The `ApplicationFailure` types the guard throws. */
export const customerActivityFailureTypes = Object.freeze({
  /** Refused for good. Nothing was sent. */
  refused: 'CustomerActivityRefused',
  /** Refused for now, and safe to retry. Nothing was sent. */
  unavailable: 'CustomerActivityUnavailable',
  /** The provider rejected the request. */
  providerRejection: 'CustomerProviderRejection',
  /** The request may have reached the provider. Never retried. */
  outcomeUnknown: 'CustomerProviderOutcomeUnknown',
});

/**
 * Why a verifier can refuse. `already_dispatched` means a send was claimed, and
 * the guard also answers it to a second provider call once one has been sent.
 */
export type CustomerActivityVerifierRefusal =
  WorkerRefusalReason | 'already_dispatched';

/** The fixed reason carried in a guard failure's `details`. */
export type CustomerActivityRefusalReason =
  | CustomerActivityVerifierRefusal
  | 'outside_attempt'
  | 'invalid_input'
  | 'namespace_mismatch'
  | 'binding_changed'
  | 'authority_unreadable'
  | 'verifier_unavailable'
  | 'resolver_unavailable';

const retryable: Record<CustomerActivityRefusalReason, boolean> = {
  authority_unreadable: true,
  verifier_unavailable: true,
  resolver_unavailable: true,
  heartbeat_stale: true,
  registration_missing: true,
  generation_changed: true,
  worker_not_active: true,
  worker_draining: true,
  local_permission_disabled: true,
  no_capacity: true,
  no_candidates: true,
  connection_offline: true,
  connection_exhausted: true,
  already_dispatched: false,
  outside_attempt: false,
  invalid_input: false,
  namespace_mismatch: false,
  binding_changed: false,
  unsafe_request: false,
  unknown_feature: false,
  grant_revoked: false,
  grant_principal_mismatch: false,
  grant_scope_mismatch: false,
  grant_activity_missing: false,
  grant_capability_missing: false,
  grant_connection_missing: false,
  grant_billing_missing: false,
  connection_unknown: false,
  connection_revoked: false,
  connection_revision_changed: false,
  connection_not_verified: false,
  scope_changed: false,
  installation_changed: false,
  activity_not_accepted: false,
  runtime_unsupported: false,
  capability_unavailable: false,
};

/**
 * What the host approved for one operation when it admitted it. Nothing in a
 * payload supplies it.
 */
export type CustomerActivityBinding = Readonly<{
  namespace: string;
  activityName: string;
  principal: string;
  scope: string;
  installationId: string;
  connection: Readonly<{
    reference: WorkerConnectionReference;
    revision: number;
  }>;
  billingIntent?: string;
}>;

export type CustomerActivityVerification = Readonly<
  Pick<
    TemporalWorkerAttempt,
    | 'namespace'
    | 'workflowId'
    | 'runId'
    | 'activityName'
    | 'attemptNumber'
    | 'operationId'
  > & {
    /** `dispatch` is the last call before the send. */
    phase: 'authorization' | 'dispatch';
    signal: AbortSignal;
  }
>;

export type CustomerActivityVerdict =
  | Readonly<{ ok: true; binding: CustomerActivityBinding }>
  | Readonly<{ ok: false; reason: CustomerActivityVerifierRefusal }>;

/**
 * The host's policy check. A throw means it could not answer. Answer with the
 * binding recorded when the operation was admitted, never the current one: the
 * guard keeps nothing between attempts, so it cannot tell that the owner has
 * since consented again, and would send an old operation under the new consent.
 */
export type CustomerActivityVerifier = (
  verification: CustomerActivityVerification,
) => Promise<CustomerActivityVerdict>;

export type CustomerConnectionRequest = Readonly<{
  reference: WorkerConnectionReference;
  revision: number;
  billingIntent?: string;
  operationId: string;
  signal: AbortSignal;
}>;

/**
 * Find the local credential for a connection at exactly this revision.
 * `undefined` means there is no entry for it.
 */
export type CustomerConnectionResolver<Credential> = (
  request: CustomerConnectionRequest,
) => Promise<Credential | undefined>;

export type CustomerProviderSend<Input, Credential> = Readonly<{
  input: Input;
  credential: Credential;
  /** The attempt's `operationId`, the same on every retry. */
  idempotencyKey: string;
  signal: AbortSignal;
}>;

/**
 * Throw this from `send` when the provider answered that it did not perform the
 * request. It carries no text, so no provider message can reach History.
 */
export class CustomerProviderRejection extends Error {
  readonly retryable: boolean;
  constructor({ retryable }: Readonly<{ retryable: boolean }>) {
    super('The provider rejected the request');
    this.name = 'CustomerProviderRejection';
    this.retryable = retryable;
  }
}

export type CustomerActivityGuard<Credential> = Readonly<{
  /**
   * Authorize, resolve the credential and send, inside an adapter attempt.
   * `parseInput` must throw for anything it does not expect, unknown keys
   * included. One attempt makes at most one provider call, because every call
   * in it would carry the same idempotency key.
   */
  dispatch<Input, Result>(
    operation: Readonly<{
      input: unknown;
      parseInput(input: unknown): Input | Promise<Input>;
      send(request: CustomerProviderSend<Input, Credential>): Promise<Result>;
    }>,
  ): Promise<Result>;
}>;

// Every failure is built here from fixed text, and none carries a cause.
const failure = (
  type: string,
  message: string,
  canRetry: boolean,
  reason?: CustomerActivityRefusalReason,
) =>
  ApplicationFailure.create({
    type,
    message,
    nonRetryable: !canRetry,
    ...(reason && { details: [reason] }),
  });

const outcomeUnknown = (reason?: 'already_dispatched') =>
  failure(
    customerActivityFailureTypes.outcomeUnknown,
    'The provider request may have been sent, and its outcome is unknown',
    false,
    reason,
  );

function refusal(reason: CustomerActivityRefusalReason) {
  if (reason === 'already_dispatched') return outcomeUnknown(reason);
  const canRetry = retryable[reason];
  return failure(
    canRetry
      ? customerActivityFailureTypes.unavailable
      : customerActivityFailureTypes.refused,
    `Refused the operation: ${reason}`,
    canRetry,
    reason,
  );
}

const text = (value: unknown) => {
  if (typeof value !== 'string' || !value) throw new TypeError('not text');
  return value;
};

/** Copy a verdict into plain values, or throw when it is not one. */
function readVerdict(verdict: CustomerActivityVerdict) {
  if (verdict.ok === false) {
    const { reason } = verdict;
    if (!Object.hasOwn(retryable, reason)) throw new TypeError('reason');
    return { ok: false, reason } as const;
  }
  if (verdict.ok !== true) throw new TypeError('verdict');
  const { binding } = verdict;
  const { reference, revision } = binding.connection;
  const { billingIntent } = binding;
  if (!Number.isSafeInteger(revision)) throw new TypeError('revision');
  return {
    ok: true,
    binding: {
      namespace: text(binding.namespace),
      activityName: text(binding.activityName),
      principal: text(binding.principal),
      scope: text(binding.scope),
      installationId: text(binding.installationId),
      connection: {
        reference: { scope: text(reference.scope), id: text(reference.id) },
        revision,
      },
      ...(billingIntent !== undefined && {
        billingIntent: text(billingIntent),
      }),
    } satisfies CustomerActivityBinding,
  } as const;
}

/**
 * Run a host call without letting its error out. An abort is thrown as the
 * signal's own reason, so Temporal and the adapter still see a cancellation.
 */
async function ask<Value>(
  work: () => Promise<Value>,
  signal: AbortSignal,
  unavailable: 'verifier_unavailable' | 'resolver_unavailable',
): Promise<Value> {
  try {
    return await abortable(work, signal);
  } catch {
    signal.throwIfAborted();
    throw refusal(unavailable);
  }
}

/** Refuse unless the binding names this attempt and authority still allows it. */
function allow(
  binding: CustomerActivityBinding,
  attempt: TemporalWorkerAttempt,
  authority: CustomerAttemptAuthority,
) {
  const mismatches = [
    ['namespace', attempt.namespace, 'namespace_mismatch'],
    ['activityName', attempt.activityName, 'grant_activity_missing'],
    ['principal', authority.principal, 'grant_principal_mismatch'],
    ['scope', authority.scope, 'grant_scope_mismatch'],
    ['installationId', authority.installationId, 'installation_changed'],
  ] as const;
  for (const [field, expected, reason] of mismatches)
    if (binding[field] !== expected) throw refusal(reason);
  let check: ReturnType<CustomerAttemptAuthority['check']>;
  try {
    check = authority.check(binding);
  } catch {
    throw refusal('authority_unreadable');
  }
  if (!check.ok) throw refusal(check.reason);
}

/** The one call that holds an attempt. */
type Claim = {
  /**
   * What any other call in the attempt throws. It settles once the holder
   * reaches its send or ends before it, so nothing is reported as maybe sent
   * before something is.
   */
  answer: Promise<unknown>;
  /** The holder has reached its send, so nothing is waiting on a callback. */
  sent: boolean;
};

// Attempts whose one provider call is under way or made. Every guard in the
// process shares it, because the idempotency key belongs to the attempt.
const claims = new WeakMap<TemporalWorkerAttempt, Claim>();
// Set inside the holder's host callbacks, and in whatever they start. A call
// made from one before the send cannot wait for the holder, which may be waiting
// for it.
const holding = new AsyncLocalStorage<Claim>();

/** Guard provider calls made by Activities the customer Worker adapter hosts. */
export function createCustomerActivityGuard<Credential>({
  verify,
  resolveConnection,
}: Readonly<{
  verify: CustomerActivityVerifier;
  resolveConnection: CustomerConnectionResolver<Credential>;
}>): CustomerActivityGuard<Credential> {
  return {
    async dispatch({ input, parseInput, send }) {
      const attempt = currentWorkerAttempt();
      const authority = attempt && customerAttemptAuthority(attempt);
      if (!attempt || !authority) throw refusal('outside_attempt');
      // Read and taken before the first await, so two calls cannot both pass.
      const holder = claims.get(attempt);
      if (holder) {
        // The context outlives the callback, so this holds only until the send.
        if (!holder.sent && holding.getStore() === holder)
          throw failure(
            customerActivityFailureTypes.refused,
            'Refused a provider call made from inside another before its send',
            false,
          );
        throw await holder.answer;
      }
      // After the claim, so an attempt that sent still reports it.
      if (!authority.running()) throw refusal('outside_attempt');
      const { promise, resolve: answerOthers } =
        Promise.withResolvers<unknown>();
      const claim: Claim = { answer: promise, sent: false };
      claims.set(attempt, claim);
      try {
        let parsed: Awaited<ReturnType<typeof parseInput>>;
        try {
          parsed = await holding.run(claim, async () => parseInput(input));
        } catch {
          throw refusal('invalid_input');
        }
        const { operationId, signal, workflowId } = attempt;

        async function approve(phase: CustomerActivityVerification['phase']) {
          signal.throwIfAborted();
          const verdict = await ask(
            async () =>
              readVerdict(
                await holding.run(claim, verify, {
                  namespace: attempt!.namespace,
                  ...(workflowId !== undefined && { workflowId }),
                  runId: attempt!.runId,
                  activityName: attempt!.activityName,
                  attemptNumber: attempt!.attemptNumber,
                  operationId,
                  phase,
                  signal,
                }),
              ),
            signal,
            'verifier_unavailable',
          );
          if (!verdict.ok) throw refusal(verdict.reason);
          return verdict.binding;
        }

        const approved = await approve('authorization');
        allow(approved, attempt, authority);
        const { reference, revision } = approved.connection;
        const credential = await ask(
          () =>
            holding.run(claim, resolveConnection, {
              reference: { ...reference },
              revision,
              ...(approved.billingIntent !== undefined && {
                billingIntent: approved.billingIntent,
              }),
              operationId,
              signal,
            }),
          signal,
          'resolver_unavailable',
        );
        if (credential === undefined) throw refusal('connection_unknown');

        const current = await approve('dispatch');
        // Nothing from here to the send may await, so no check can go stale.
        signal.throwIfAborted();
        if (!authority.running()) throw refusal('outside_attempt');
        allow(current, attempt, authority);
        if (
          current.connection.reference.scope !== reference.scope ||
          current.connection.reference.id !== reference.id ||
          current.connection.revision !== revision
        )
          throw refusal('connection_revision_changed');
        if (current.billingIntent !== approved.billingIntent)
          throw refusal('binding_changed');

        claim.sent = true;
        answerOthers(refusal('already_dispatched'));
        try {
          // An abort settles this at once, whether or not `send` honors it.
          return await abortable(
            () =>
              send({
                input: parsed,
                credential,
                idempotencyKey: operationId,
                signal,
              }),
            signal,
          );
        } catch (error) {
          if (error instanceof CustomerProviderRejection) {
            const canRetry = error.retryable === true;
            throw failure(
              customerActivityFailureTypes.providerRejection,
              'The provider rejected the request',
              canRetry,
            );
          }
          throw outcomeUnknown();
        }
      } catch (error) {
        // A call that ended before its send leaves the attempt unused, and
        // one that overlapped it gets the same answer rather than a turn.
        if (!claim.sent) {
          claims.delete(attempt);
          answerOthers(error);
        }
        throw error;
      }
    },
  };
}

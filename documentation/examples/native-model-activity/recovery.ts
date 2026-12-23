/**
 * Keep a model call from being paid for twice on a guess when the provider's
 * response or the Worker is lost. The host passes what `createRecoverableSend`
 * returns as the `send` of the customer Activity guard.
 *
 * The store is one SQLite file on one host's local disk. It holds the identity
 * of a request and the provider's receipt, never a credential or the input.
 */
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

/** What one record stands for. An attempt that differs in any field is refused. */
export type ReceiptIdentity = Readonly<{
  /** The attempt's `operationId`, also the provider's idempotency key. */
  operationId: string;
  namespace: string;
  /** The organization and environment. */
  scope: string;
  activityName: string;
  connection: Readonly<{ scope: string; id: string; revision: number }>;
  inputDigest: string;
}>;

export type ReceiptRecord =
  | Readonly<{ state: 'claimed' | 'uncertain' }>
  | Readonly<{ state: 'completed'; receipt: string }>;

export type ReceiptClaim =
  /** This owner may send, once. */
  | Readonly<{ status: 'claimed' }>
  /** Another attempt claimed it and has not settled it. */
  | Readonly<{ status: 'held'; owner: string }>
  | Readonly<{ status: 'completed'; receipt: string }>
  | Readonly<{ status: 'uncertain' | 'conflict' }>;

export type ReceiptStore = Disposable &
  Readonly<{
    claim(identity: ReceiptIdentity, owner: string): ReceiptClaim;
    /** `claimed` to `completed`, only while `owner` still holds the claim. */
    complete(operationId: string, owner: string, receipt: string): boolean;
    /** `claimed` to `uncertain`, only while `owner` still holds the claim. */
    markUncertain(operationId: string, owner: string): boolean;
    /** Delete the claim of a request the provider did not perform. */
    release(operationId: string, owner: string): boolean;
    /**
     * `uncertain` to `completed`. Only the host calls this, after its own
     * lookup found the provider's receipt.
     */
    reconcile(operationId: string, receipt: string): boolean;
    read(operationId: string): ReceiptRecord | undefined;
  }>;

export function openReceiptStore(path: string): ReceiptStore {
  // Another process on this file can hold its write lock for a moment.
  const database = new DatabaseSync(path, { timeout: 5_000 });
  database.exec(`
    CREATE TABLE IF NOT EXISTS receipts (
      operation_id TEXT PRIMARY KEY,
      identity TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('claimed', 'completed', 'uncertain')),
      owner TEXT NOT NULL,
      receipt TEXT
    ) STRICT
  `);
  const insert = database.prepare(`
    INSERT INTO receipts (operation_id, identity, state, owner)
    VALUES (?, ?, 'claimed', ?)
    ON CONFLICT (operation_id) DO NOTHING
  `);
  const select = database.prepare(
    'SELECT identity, state, owner, receipt FROM receipts WHERE operation_id = ?',
  );
  // Each change names the state it moves from, so a late writer changes nothing.
  const complete = database.prepare(`
    UPDATE receipts SET state = 'completed', receipt = ?
    WHERE operation_id = ? AND owner = ? AND state = 'claimed'
  `);
  const uncertain = database.prepare(`
    UPDATE receipts SET state = 'uncertain'
    WHERE operation_id = ? AND owner = ? AND state = 'claimed'
  `);
  const release = database.prepare(`
    DELETE FROM receipts
    WHERE operation_id = ? AND owner = ? AND state = 'claimed'
  `);
  const reconcile = database.prepare(`
    UPDATE receipts SET state = 'completed', receipt = ?
    WHERE operation_id = ? AND state = 'uncertain'
  `);
  const changed = ({ changes }: { changes: number | bigint }) =>
    Number(changes) === 1;

  return {
    claim(identity, owner) {
      const { operationId, namespace, scope, activityName } = identity;
      const { connection, inputDigest } = identity;
      // Written field by field, so the same identity always reads the same.
      const written = JSON.stringify([
        namespace,
        scope,
        activityName,
        connection.scope,
        connection.id,
        connection.revision,
        inputDigest,
      ]);
      // One write lock, so the row cannot go between the insert and the read.
      database.exec('BEGIN IMMEDIATE');
      try {
        let claim: ReceiptClaim = { status: 'claimed' };
        if (!changed(insert.run(operationId, written, owner))) {
          const row = select.get(operationId)!;
          claim =
            row.identity !== written
              ? { status: 'conflict' }
              : row.state === 'claimed'
                ? { status: 'held', owner: String(row.owner) }
                : row.state === 'completed'
                  ? { status: 'completed', receipt: String(row.receipt) }
                  : { status: 'uncertain' };
        }
        database.exec('COMMIT');
        return claim;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    complete: (operationId, owner, receipt) =>
      changed(complete.run(receipt, operationId, owner)),
    markUncertain: (operationId, owner) =>
      changed(uncertain.run(operationId, owner)),
    release: (operationId, owner) => changed(release.run(operationId, owner)),
    reconcile: (operationId, receipt) =>
      changed(reconcile.run(receipt, operationId)),
    read(operationId) {
      const row = select.get(operationId);
      if (!row) return undefined;
      return row.state === 'completed'
        ? { state: 'completed', receipt: String(row.receipt) }
        : { state: row.state === 'claimed' ? 'claimed' : 'uncertain' };
    },
    [Symbol.dispose]() {
      database.close();
    },
  };
}

/** What the guard hands `send`. */
export type ProviderRequest<Input, Credential> = Readonly<{
  input: Input;
  credential: Credential;
  idempotencyKey: string;
  signal: AbortSignal;
}>;

export type RecoverableSendOptions<Input, Credential> = Readonly<{
  store: ReceiptStore;
  /** The adapter's `scope`. */
  scope: string;
  /** `CustomerProviderRejection` from `sempiternal-web/server/worker`. */
  Rejection: new (options: { retryable: boolean }) => Error;
  /** `currentWorkerAttempt` from `sempiternal-web/server/worker`. */
  currentAttempt():
    Readonly<{ namespace: string; activityName: string }> | undefined;
  /**
   * Make the one request. Throw `Rejection` only when the provider answered
   * that it did not perform it.
   */
  send(request: ProviderRequest<Input, Credential>): Promise<string>;
  /**
   * Ask a provider that offers it for the receipt of the request under this
   * key, without sending. `undefined` means it has none, which does not prove
   * the request will never arrive.
   */
  lookup?(
    request: ProviderRequest<Input, Credential>,
  ): Promise<string | undefined>;
}>;

const unknownOutcome = () =>
  new Error('The outcome of the provider request is unknown');

/**
 * A `send` that claims the request in the store before it sends, so no later
 * attempt sends it again. The guard reports whatever this throws, other than
 * `Rejection`, as `CustomerProviderOutcomeUnknown`, which is never retried.
 *
 * The digest is over `JSON.stringify(input)`, so `parseInput` must build its
 * object with the same key order every time.
 */
export function createRecoverableSend<
  Input,
  Credential extends Readonly<{ connection: ReceiptIdentity['connection'] }>,
>({
  store,
  scope,
  Rejection,
  currentAttempt,
  send,
  lookup,
}: RecoverableSendOptions<Input, Credential>) {
  return async (request: ProviderRequest<Input, Credential>) => {
    const attempt = currentAttempt();
    if (!attempt) throw new Rejection({ retryable: false });
    const operationId = request.idempotencyKey;
    const owner = randomUUID();
    let claim: ReceiptClaim;
    try {
      claim = store.claim(
        {
          operationId,
          namespace: attempt.namespace,
          scope,
          activityName: attempt.activityName,
          connection: request.credential.connection,
          inputDigest: createHash('sha256')
            .update(JSON.stringify(request.input))
            .digest('hex'),
        },
        owner,
      );
    } catch {
      // Nothing was sent, so a later attempt may try.
      throw new Rejection({ retryable: true });
    }

    /**
     * Settle a claim whose request may have been sent, without sending. With no
     * receipt the request may still be in flight, so the row is `uncertain`.
     */
    async function recover(holder: string) {
      let found: string | undefined;
      try {
        found = await lookup?.(request);
      } catch {
        // A lookup that cannot answer is no receipt.
      }
      if (found === undefined) store.markUncertain(operationId, holder);
      else store.complete(operationId, holder, found);
      const record = store.read(operationId);
      if (record?.state === 'completed') return record.receipt;
      throw unknownOutcome();
    }

    if (claim.status === 'conflict') throw new Rejection({ retryable: false });
    if (claim.status === 'completed') return claim.receipt;
    if (claim.status === 'uncertain') throw unknownOutcome();
    if (claim.status === 'held') return recover(claim.owner);

    let receipt: string;
    try {
      receipt = await send(request);
    } catch (error) {
      if (!(error instanceof Rejection)) return recover(owner);
      store.release(operationId, owner);
      throw error;
    }
    if (store.complete(operationId, owner, receipt)) return receipt;
    // Another attempt settled the row first, and a late response cannot.
    const record = store.read(operationId);
    if (record?.state === 'completed') return record.receipt;
    throw unknownOutcome();
  };
}

/**
 * Check before starting a new operation that repeats an earlier request. Start
 * it under a new Workflow ID, which gives it a new provider key, and only once
 * the earlier Workflow has closed. An `uncertain` request may have been
 * performed, so repeating it needs the host to accept that it may pay twice.
 */
export function assertRetryAllowed(
  store: ReceiptStore,
  previousOperationId: string,
  { acceptDuplicatePayment = false } = {},
) {
  const state = store.read(previousOperationId)?.state;
  if (state === 'claimed')
    throw new Error('The earlier request has not settled');
  if (state === 'completed')
    throw new Error('The earlier request completed, so read its receipt');
  if (state === 'uncertain' && !acceptDuplicatePayment)
    throw new Error('The earlier request may have been performed');
}

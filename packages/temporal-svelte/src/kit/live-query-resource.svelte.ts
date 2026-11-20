import type { RemoteLiveQuery } from '$app/server';
import { isHttpError } from '@sveltejs/kit';
import { untrack } from 'svelte';
import { failureSchema, TemporalOperationError } from 'temporal-integration';
import type { OperationEnvelope, OperationError } from 'temporal-integration';
import {
  isAuthorizationFailure,
  resourceError,
} from '../read-resource.svelte.js';
import type { ResourceResult } from '../read-resource.svelte.js';

/** One cumulative, contiguous window of entries in offset order. */
export type KitLiveWindow<Entry> = {
  fromOffset: number;
  entries: readonly Entry[];
  /** Close this window and open a fresh query from the accepted offset. */
  rotate?: boolean;
};

/** Explicit arguments to a host's authorized live query. */
export type KitLiveResume = {
  offset: number;
  windowId: string;
  /** Stop the server iterator by this deadline, clamped by host policy. */
  expiresAt: number;
};

export type KitLiveSnapshot<Entry> = {
  fromOffset: number;
  nextOffset: number;
  entries: readonly Entry[];
};

export type KitLiveQueryStatus =
  'idle' | 'connecting' | 'observing' | 'ended' | 'failed';

type Selection = { key: string; scopeKey: string };
type LiveEvent<Entry> =
  KitLiveWindow<Entry> | Extract<OperationEnvelope<never>, { ok: false }>;

function sameSelection(left: Selection, right: Selection) {
  return left.key === right.key && left.scopeKey === right.scopeKey;
}

type Connection<Entry> = Selection & {
  iterator?: AsyncIterator<LiveEvent<Entry>>;
  stopWatching?: () => void;
};

function closeIterator<Entry>(connection: Connection<Entry>) {
  const iterator = connection.iterator;
  connection.iterator = undefined;
  void iterator?.return?.().catch(() => undefined);
}

/**
 * Own an optional Kit live query. Pass an SSR seed from one loader and call
 * connect in the browser. Queries must yield cumulative windows and end within
 * each requested deadline, including when there are no new entries.
 */
export function createKitLiveQueryResource<Input, Entry>(options: {
  operationId: string;
  readInput: () => Input;
  key: (input: Input) => string;
  scopeKey: (input: Input) => string;
  query: (
    input: Input,
    resume: KitLiveResume,
  ) => RemoteLiveQuery<LiveEvent<Entry>>;
  initial?: ResourceResult<KitLiveWindow<Entry>> & { scopeKey: string };
  maxEntries?: number;
  windowMilliseconds?: number;
}) {
  const maxEntries = options.maxEntries ?? 128;
  const windowMilliseconds = options.windowMilliseconds ?? 15_000;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1)
    throw new RangeError('Live query maxEntries must be a positive integer.');
  if (
    !Number.isSafeInteger(windowMilliseconds) ||
    windowMilliseconds < 1 ||
    windowMilliseconds > 60_000
  )
    throw new RangeError(
      'Live query windowMilliseconds must be between 1 and 60000.',
    );

  const identify = (input: Input): Selection => ({
    key: options.key(input),
    scopeKey: options.scopeKey(input),
  });
  const selected = $derived(identify(options.readInput()));
  const initialSelection = untrack(() => selected);
  let owner = $state.raw(initialSelection);
  let result = $state.raw<ResourceResult<KitLiveSnapshot<Entry>> | undefined>(
    options.initial && sameSelection(options.initial, initialSelection)
      ? {
          key: options.initial.key,
          receivedAt: options.initial.receivedAt,
          data: applyWindow(options.initial.data),
        }
      : undefined,
  );
  let status = $state<KitLiveQueryStatus>('idle');
  let problem = $state.raw<OperationError>();
  let activeQuery = $state.raw<RemoteLiveQuery<LiveEvent<Entry>>>();
  let connection: Connection<Entry> | undefined;
  let disposed = false;

  function invalidWindow(message: string) {
    return new TemporalOperationError({
      operationId: options.operationId,
      code: 'INVALID_RESPONSE',
      message,
      retry: 'safe-to-retry',
      outcome: 'not-dispatched',
    });
  }

  function applyWindow(
    window: KitLiveWindow<Entry>,
    previous?: KitLiveSnapshot<Entry>,
    expectedOffset?: number,
  ): KitLiveSnapshot<Entry> {
    if (
      !window ||
      !Number.isSafeInteger(window.fromOffset) ||
      window.fromOffset < 0 ||
      !Array.isArray(window.entries) ||
      window.entries.length > maxEntries ||
      !Number.isSafeInteger(window.fromOffset + window.entries.length) ||
      (window.rotate !== undefined && typeof window.rotate !== 'boolean')
    )
      throw invalidWindow('The live query returned an invalid window.');

    const offset = expectedOffset ?? window.fromOffset;
    const nextOffset = window.fromOffset + window.entries.length;
    if (window.fromOffset > offset) {
      throw invalidWindow(
        `The live query skipped entries beginning at offset ${offset}.`,
      );
    }
    if (previous && nextOffset <= offset) return previous;

    const entries = [
      ...(previous?.entries ?? []),
      ...window.entries.slice(offset - window.fromOffset),
    ].slice(-maxEntries);
    return { fromOffset: nextOffset - entries.length, nextOffset, entries };
  }

  function retire(current: Connection<Entry>) {
    connection = undefined;
    activeQuery = undefined;
    current.stopWatching?.();
    closeIterator(current);
  }

  function disconnect() {
    if (connection) retire(connection);
    status = 'idle';
  }

  function synchronize(next: Selection) {
    if (sameSelection(owner, next)) return;
    disconnect();
    result = undefined;
    problem = undefined;
    owner = next;
  }

  async function observe(input: Input, current: Connection<Entry>) {
    const isCurrent = () =>
      connection === current && sameSelection(current, selected);
    try {
      while (isCurrent()) {
        const query = options.query(input, {
          offset: result?.data.nextOffset ?? 0,
          windowId: crypto.randomUUID(),
          expiresAt: Date.now() + windowMilliseconds,
        });
        const iterator = query[Symbol.asyncIterator]();
        activeQuery = query;
        current.iterator = iterator;
        while (isCurrent()) {
          const event = await iterator.next();
          if (!isCurrent()) return;
          if (event.done) {
            status = 'ended';
            return;
          }
          const window = event.value;
          if (window && typeof window === 'object' && 'ok' in window) {
            const envelope = failureSchema.safeParse(window);
            if (!envelope.success)
              throw invalidWindow(
                'The live query returned an invalid failure envelope.',
              );
            throw new TemporalOperationError(envelope.data.error);
          }
          const previous = result?.data;
          const data = applyWindow(window, previous, previous?.nextOffset ?? 0);
          if (data !== previous)
            result = { key: current.key, data, receivedAt: Date.now() };
          status = 'observing';
          if (window.rotate) break;
        }
        closeIterator(current);
      }
    } catch (cause) {
      if (!isCurrent()) return;
      const code = isHttpError(cause, 401)
        ? 'UNAUTHENTICATED'
        : isHttpError(cause, 403)
          ? 'FORBIDDEN'
          : undefined;
      problem = code
        ? {
            operationId: options.operationId,
            code,
            message: 'Access to the live query was denied.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          }
        : resourceError(options.operationId, cause);
      if (isAuthorizationFailure(problem)) result = undefined;
      status = 'failed';
    } finally {
      if (connection === current) {
        if (sameSelection(owner, selected)) retire(current);
        else synchronize(selected);
      }
    }
  }

  function connect() {
    if (typeof window === 'undefined' || disposed) return;
    const input = options.readInput();
    synchronize(identify(input));
    if (connection) return;
    const current: Connection<Entry> = { ...owner };
    connection = current;
    current.stopWatching = $effect.root(() => {
      $effect(() => {
        const next = selected;
        // Retire the previous iterator without subscribing to its reactive state.
        untrack(() => synchronize(next));
      });
    });
    problem = undefined;
    status = 'connecting';
    void observe(input, current);
  }

  return {
    get result() {
      return sameSelection(owner, selected) ? result : undefined;
    },
    get status(): KitLiveQueryStatus {
      return sameSelection(owner, selected) ? status : 'idle';
    },
    get connected() {
      return (
        sameSelection(owner, selected) && (activeQuery?.connected ?? false)
      );
    },
    get error() {
      return sameSelection(owner, selected) ? problem : undefined;
    },
    connect,
    disconnect,
    reconnect() {
      disconnect();
      connect();
    },
    dispose() {
      disconnect();
      disposed = true;
      result = undefined;
      problem = undefined;
    },
  };
}

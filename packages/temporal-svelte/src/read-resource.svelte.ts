import { untrack } from 'svelte';
import { canceled, TemporalOperationError } from 'sempiternal-web';
import type { OperationError } from 'sempiternal-web';

export type ResourceResult<Data> = {
  key: string;
  data: Data;
  receivedAt: number;
};

export type ReadResource<Data> = {
  readonly result: ResourceResult<Data> | undefined;
  readonly isInitialLoading: boolean;
  readonly isRefreshing: boolean;
  readonly isStale: boolean;
  readonly isPreviousResult: boolean;
  readonly initialError: OperationError | undefined;
  readonly refreshError: OperationError | undefined;
  refresh(): Promise<void>;
  invalidate(): void;
  activate(): () => void;
  dispose(): void;
};

export type ReadResourceOptions<Input, Data> = {
  operationId: string;
  readInput: () => Input;
  key: (input: Input) => string;
  scopeKey: (input: Input) => string;
  read: (input: Input, signal: AbortSignal) => Promise<Data>;
  initial?: ResourceResult<Data>;
  keepPrevious?: boolean;
  /** Revalidate a matching provisional seed on activation while keeping it visible. */
  shouldRefreshSeed?: (data: Data, input: Input) => boolean;
  shouldReadAutomatically?: (input: Input) => boolean;
  onAuthorizationFailure?: () => void;
  freshness?: {
    staleAfterMs?: number;
    pollEveryMs?: number;
    focus?: boolean;
    reconnect?: boolean;
  };
};

export function resourceError(
  operationId: string,
  error: unknown,
): OperationError {
  if (error instanceof TemporalOperationError) return error.detail;
  return {
    operationId,
    code: 'INTERNAL',
    message: 'The resource request could not be completed.',
    retry: 'unknown',
    outcome: 'not-dispatched',
  };
}

export function isAuthorizationFailure(error: OperationError) {
  return error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED';
}

/** Allocate one finite read owner. Activation leases are optional and browser-only. */
export function createReadController<Input, Data>(
  options: ReadResourceOptions<Input, Data>,
) {
  const initialInput = untrack(options.readInput);
  const initialKey = options.key(initialInput);
  let activeKey = $state(initialKey);
  let securityKey = $state(options.scopeKey(initialInput));
  let result = $state.raw<ResourceResult<Data> | undefined>(
    options.initial?.key === initialKey ? options.initial : undefined,
  );
  let initialError = $state.raw<OperationError>();
  let refreshError = $state.raw<OperationError>();
  let pending = $state(false);
  let invalidated = $state(false);
  let freshnessTime = $state(Date.now());
  let generation = $state(0);
  let disposed = false;
  let leases = 0;
  let stop: (() => void) | undefined;
  let activeRead:
    { controller: AbortController; promise: Promise<void> } | undefined;
  let freshnessTimer: ReturnType<typeof setTimeout> | undefined;
  const previous = $derived(result !== undefined && result.key !== activeKey);
  const stale = $derived(
    invalidated ||
      previous ||
      (result !== undefined &&
        options.freshness?.staleAfterMs !== undefined &&
        freshnessTime >= result.receivedAt + options.freshness.staleAfterMs),
  );

  function tickFreshness() {
    clearTimeout(freshnessTimer);
    freshnessTime = Date.now();
    const staleAfterMs = options.freshness?.staleAfterMs;
    if (!leases || !result || staleAfterMs === undefined) return;
    const remaining = result.receivedAt + staleAfterMs - freshnessTime;
    if (remaining > 0)
      freshnessTimer = setTimeout(() => {
        freshnessTime = Date.now();
      }, remaining);
  }

  function stopRead() {
    const read = activeRead;
    activeRead = undefined;
    read?.controller.abort();
    pending = false;
  }

  function synchronize(input: Input) {
    const key = options.key(input);
    const scope = options.scopeKey(input);
    if (key === activeKey && scope === securityKey) return false;
    const keep = options.keepPrevious && scope === securityKey;
    stopRead();
    if (!keep) result = undefined;
    activeKey = key;
    securityKey = scope;
    generation++;
    initialError = undefined;
    refreshError = undefined;
    invalidated = false;
    return true;
  }

  function publish(data: Data, receivedAt: number) {
    result = { data, key: activeKey, receivedAt };
    invalidated = false;
    tickFreshness();
  }

  function refreshInput(input: Input): Promise<void> {
    if (disposed) return Promise.reject(canceled(options.operationId));
    synchronize(input);
    if (activeRead) return activeRead.promise;
    const controller = new AbortController();
    const capturedGeneration = generation;
    const isCurrent = () =>
      !disposed &&
      !controller.signal.aborted &&
      capturedGeneration === generation &&
      options.key(untrack(options.readInput)) === activeKey &&
      options.scopeKey(untrack(options.readInput)) === securityKey;
    pending = true;
    initialError = undefined;
    refreshError = undefined;
    const promise = Promise.resolve().then(async () => {
      try {
        if (!isCurrent()) throw canceled(options.operationId);
        const data = await options.read(input, controller.signal);
        if (!isCurrent()) throw canceled(options.operationId);
        publish(data, Date.now());
      } catch (cause) {
        if (!isCurrent()) throw canceled(options.operationId);
        const error = resourceError(options.operationId, cause);
        if (error.code !== 'CANCELED') {
          if (isAuthorizationFailure(error)) {
            result = undefined;
            options.onAuthorizationFailure?.();
          }
          if (result?.key === activeKey) {
            refreshError = error;
            invalidated = true;
          } else initialError = error;
        }
        throw new TemporalOperationError(error, { cause });
      } finally {
        if (activeRead?.controller === controller) {
          activeRead = undefined;
          pending = false;
        }
      }
    });
    activeRead = { controller, promise };
    return promise;
  }

  function refresh() {
    return refreshInput(untrack(options.readInput));
  }

  function startLifecycle() {
    const automatic = () => {
      const input = untrack(options.readInput);
      if (options.shouldReadAutomatically?.(input) !== false)
        void refreshInput(input).catch(() => undefined);
    };
    const releaseEffect = $effect.root(() => {
      $effect(() => {
        const input = options.readInput();
        untrack(() => {
          const changed = synchronize(input);
          const provisionalSeed =
            result !== undefined &&
            result === options.initial &&
            options.shouldRefreshSeed?.(result.data, input);
          if (
            (changed || ((!result || provisionalSeed) && !initialError)) &&
            options.shouldReadAutomatically?.(input) !== false
          )
            void refreshInput(input).catch(() => undefined);
        });
      });
    });
    const poll = options.freshness?.pollEveryMs;
    const timer = poll && poll > 0 ? setInterval(automatic, poll) : undefined;
    if (options.freshness?.focus) window.addEventListener('focus', automatic);
    if (options.freshness?.reconnect)
      window.addEventListener('online', automatic);
    tickFreshness();
    return () => {
      releaseEffect();
      clearInterval(timer);
      clearTimeout(freshnessTimer);
      window.removeEventListener('focus', automatic);
      window.removeEventListener('online', automatic);
      stopRead();
    };
  }

  function requireCurrent(key: string, expectedGeneration: number) {
    if (disposed || key !== activeKey || expectedGeneration !== generation)
      throw canceled(options.operationId);
  }

  const resource: ReadResource<Data> = {
    get result() {
      // Read the state before comparing scopes so a consumer that first sees a scope mismatch
      // still subscribes to the result that arrives once the new scope has been read.
      const current = result;
      return options.scopeKey(untrack(options.readInput)) === securityKey
        ? current
        : undefined;
    },
    get isInitialLoading() {
      return pending && result?.key !== activeKey;
    },
    get isRefreshing() {
      return pending && result?.key === activeKey;
    },
    get isStale() {
      return stale;
    },
    get isPreviousResult() {
      return previous;
    },
    get initialError() {
      return initialError;
    },
    get refreshError() {
      return refreshError;
    },
    refresh,
    invalidate() {
      if (!disposed) invalidated = true;
    },
    activate() {
      if (disposed || typeof window === 'undefined') return () => {};
      leases++;
      if (leases === 1) stop = startLifecycle();
      let released = false;
      return () => {
        if (released || disposed) return;
        released = true;
        if (--leases === 0) {
          stop?.();
          stop = undefined;
        }
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop?.();
      stop = undefined;
      stopRead();
      result = undefined;
      generation++;
      leases = 0;
    },
  };

  return {
    resource,
    // Pagination and live observers share the same accepted snapshot.
    synchronize,
    stopRead,
    get generation() {
      return generation;
    },
    replace(data: Data, key: string, expectedGeneration: number) {
      requireCurrent(key, expectedGeneration);
      publish(data, Date.now());
    },
    discard(key: string, expectedGeneration: number) {
      requireCurrent(key, expectedGeneration);
      stopRead();
      result = undefined;
      generation++;
      options.onAuthorizationFailure?.();
    },
  };
}

/** Create an explicitly owned finite read resource. */
export function createReadResource<Input, Data>(
  options: ReadResourceOptions<Input, Data>,
): ReadResource<Data> {
  return createReadController(options).resource;
}

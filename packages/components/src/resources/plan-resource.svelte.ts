import type { OperationError, OperationTransport } from 'sempiternal-web';
import { operationErrorOf, type PlanDriver } from './plan-driver.js';
import { tabCommandHistory } from './tab-command-history.svelte.js';

export type PlanStage =
  | 'idle'
  | 'preparing'
  | 'review'
  | 'applying'
  | 'applied'
  | 'failed'
  /** The apply was dispatched and its outcome is not known: reconcile, never retry. */
  | 'unconfirmed';

/** The plan's fixed errors, as the toolkit words them. */
export const planErrors = {
  changed: 'The reviewed state changed before apply.',
  expired: 'The plan expired during validation.',
} as const;

/**
 * The state machine behind a review: prepare (a read), show (a read that verifies the digest), a
 * two-press confirmation owned by the component, then apply with `confirm` equal to the digest.
 * Nothing here retries a command: a changed or expired plan is a fresh `prepare`, and an unknown
 * outcome ends in `unconfirmed`.
 */
export function createPlanResource<Plan>(options: {
  transport: () => OperationTransport;
  driver: () => PlanDriver<Plan>;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  let stage = $state<PlanStage>('idle');
  let plan = $state.raw<Plan | undefined>();
  let error = $state.raw<OperationError | undefined>();
  let result = $state.raw<unknown>();
  let controller: AbortController | undefined;
  let generation = 0;
  let sequence = 0;
  const instance = Date.now().toString(36);

  async function prepare() {
    controller?.abort();
    const mine = ++generation;
    controller = new AbortController();
    stage = 'preparing';
    plan = undefined;
    error = undefined;
    result = undefined;
    try {
      const prepared = await options
        .driver()
        .prepare(options.transport(), controller.signal);
      const shown = await options
        .driver()
        .show(options.transport(), prepared, controller.signal);
      if (mine !== generation) return;
      plan = shown;
      stage = 'review';
    } catch (cause) {
      if (mine !== generation) return;
      error = operationErrorOf(cause);
      stage = 'failed';
    }
  }

  async function apply() {
    const reviewed = plan;
    if (stage !== 'review' || reviewed === undefined) return;
    // An expired plan is never sent: the host would refuse it, and the review says so first.
    if (now() >= options.driver().expiresAt(reviewed)) {
      error = {
        code: 'CONFLICT',
        operationId: 'plan.apply',
        message: planErrors.expired,
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      };
      stage = 'failed';
      return;
    }
    const mine = ++generation;
    stage = 'applying';
    error = undefined;
    // An applied plan is a command like any other: the command journal lists it, pending first, so
    // an apply whose outcome is unknown is still there to check.
    const identity = options.driver().identity(reviewed);
    const entry = {
      id: `${instance}-plan-${++sequence}`,
      at: now(),
      connectionId: identity.connectionId,
      ...(identity.namespace === undefined
        ? {}
        : { namespace: identity.namespace }),
      operation: identity.operation,
      title: `Apply ${identity.operation}`,
    };
    tabCommandHistory.record({ ...entry, status: 'pending' });
    try {
      const applied = await options
        .driver()
        .apply(
          options.transport(),
          reviewed,
          options.driver().digest(reviewed),
        );
      tabCommandHistory.record({ ...entry, status: 'success' });
      if (mine !== generation) return;
      result = applied;
      stage = 'applied';
    } catch (cause) {
      const detail = operationErrorOf(cause);
      tabCommandHistory.record({
        ...entry,
        status: 'error',
        error: {
          code: detail.code,
          outcome: detail.outcome ?? 'unknown',
          retry: detail.retry ?? 'do-not-retry',
          message: detail.message,
        },
      });
      if (mine !== generation) return;
      error = detail;
      stage = error.code === 'UNKNOWN_OUTCOME' ? 'unconfirmed' : 'failed';
    }
  }

  return {
    get stage() {
      return stage;
    },
    get plan() {
      return plan;
    },
    get error() {
      return error;
    },
    get result() {
      return result;
    },
    prepare,
    apply,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

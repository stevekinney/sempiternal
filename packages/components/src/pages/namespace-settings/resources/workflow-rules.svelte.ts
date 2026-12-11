import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import { ruleRow, unreadRule, type RuleRow } from '../lib/settings-facts.js';
import { describeRule, listRules } from '../operations.js';

/** How many rules are described at once, so a namespace of many rules does not flood the server. */
const concurrency = 4;
/** The most pages of the list one read follows. */
const pageLimit = 20;

export type RulesState =
  | { state: 'loading' }
  /** The namespace does not serve workflow rules. */
  | { state: 'off'; error: OperationError }
  | { state: 'failed'; error: OperationError }
  | { state: 'ready'; rows: RuleRow[] };

const errorOf = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: 'workflow-rule.list',
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * The namespace's workflow rules: `workflow-rule.list` names them and `workflow-rule.describe`
 * reads each one, so the When, Then and Expires cells come from the describe and never from the
 * list. A rule whose description failed is still listed and says so. A namespace that serves no
 * rules (`DISABLED`) says that and is not an error.
 */
export function createWorkflowRules(options: {
  transport: () => OperationTransport;
  namespace: () => string | undefined;
}) {
  let state = $state.raw<RulesState>({ state: 'loading' });
  let controller: AbortController | undefined;
  let generation = 0;
  let loadedNamespace: string | undefined;

  async function load(): Promise<void> {
    const namespace = options.namespace();
    controller?.abort();
    const mine = ++generation;
    const mineController = new AbortController();
    controller = mineController;
    const { signal } = mineController;
    // Rules read for one namespace are never shown under another: a refresh of the same namespace
    // keeps its rows, a different one starts again.
    if (namespace !== loadedNamespace) state = { state: 'loading' };
    loadedNamespace = namespace;
    if (namespace === undefined) return;
    try {
      const ids: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < pageLimit; page += 1) {
        const answer = await options
          .transport()
          .execute(
            listRules,
            { namespace, ...(cursor === undefined ? {} : { cursor }) },
            { signal },
          );
        ids.push(...answer.entries.map((rule) => rule.id));
        cursor = answer.cursor;
        if (cursor === undefined) break;
      }
      const rows = Array.from<RuleRow | undefined>({ length: ids.length });
      let next = 0;
      const lane = async () => {
        for (;;) {
          const index = next++;
          const id = ids[index];
          if (id === undefined) return;
          try {
            const described = await options
              .transport()
              .execute(describeRule, { namespace, ruleId: id }, { signal });
            rows[index] = ruleRow(described.rule);
          } catch (cause) {
            if (signal.aborted) return;
            rows[index] = unreadRule(id, errorOf(cause).code);
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(concurrency, ids.length) }, lane),
      );
      if (mine !== generation || signal.aborted) return;
      state = {
        state: 'ready',
        rows: rows.filter((row): row is RuleRow => row !== undefined),
      };
    } catch (cause) {
      if (signal.aborted || mine !== generation) return;
      const error = errorOf(cause);
      state =
        error.code === 'DISABLED'
          ? { state: 'off', error }
          : { state: 'failed', error };
    }
  }

  return {
    get state() {
      return state;
    },
    load,
    dispose() {
      generation += 1;
      controller?.abort();
      loadedNamespace = undefined;
      state = { state: 'loading' };
    },
  };
}

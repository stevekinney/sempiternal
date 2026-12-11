import { createReadResource, type ReadResource } from 'temporal-svelte';
import {
  operationCapabilitiesOperation,
  savedViewOperations,
  type OperationTransport,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';
import { builtInViewNames } from '../lib/attention-model.js';

type Options = {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
};

/** The most views whose windows are read one by one; the rest of a longer list shows by name only. */
export const viewDetailLimit = 30;
/** The most rows the enrichment table draws, matching the most the view run describes. */
export const enrichmentMaximum = 20;

const freshness = { staleAfterMs: 60_000, focus: true, reconnect: true };

function createScoped<Data>(
  options: Options & {
    id: string;
    key?: () => unknown;
    enabled?: () => boolean;
  },
  read: (context: {
    transport: OperationTransport;
    namespace: string;
    signal: AbortSignal;
  }) => Promise<Data>,
): ReadResource<Data> {
  type Input = { scope: string; key: unknown };
  return createReadResource<Input, Data>({
    operationId: options.id,
    readInput: () => ({
      scope: scopeKeyOf(options.transport(), options.scope()),
      // Holding a read and releasing it is a new input, so the resource reads when it is released.
      key: [options.key?.() ?? null, options.enabled?.() ?? true],
    }),
    key: ({ scope, key }) => JSON.stringify([scope, options.id, key]),
    scopeKey: ({ scope }) => scope,
    shouldReadAutomatically: () =>
      options.scope().namespace !== undefined && (options.enabled?.() ?? true),
    read: (_input, signal) =>
      read({
        transport: options.transport(),
        namespace: options.scope().namespace ?? '',
        signal,
      }),
    freshness,
  });
}

/**
 * Whether the host installed saved views, from what `connection.capabilities` says about
 * `view.list`. An operation the host never installed answers `INVALID_INPUT` when called, so the
 * answer is read from the capability and never guessed from an error.
 */
export function createViewsConfigured(options: Options) {
  return createScoped<boolean>(
    { ...options, id: 'attention.views-configured' },
    async ({ transport, namespace, signal }) => {
      const answer = await transport.execute(
        operationCapabilitiesOperation,
        {
          namespace,
          checks: [{ operation: 'view.list', input: { namespace } }],
        },
        { signal },
      );
      return viewsConfiguredFrom(answer.checks);
    },
  );
}

/**
 * Whether `view.list` is installed, from a capability answer. The gateway answers one entry for
 * each check, so an answer without one is a failed read the page can retry, never a wait.
 */
export function viewsConfiguredFrom(
  checks: readonly { operation: string; installation: string }[],
): boolean {
  const entry = checks.find((check) => check.operation === 'view.list');
  if (entry === undefined)
    throw new Error(
      'The capability report left out view.list, so whether saved views are configured is unknown.',
    );
  return entry.installation === 'installed';
}

export type ViewRow = {
  name: string;
  builtIn: boolean;
  /** The window the view looks back over, when its definition says one and was read. */
  sinceSeconds?: number;
};

/** Every view name `view.list` returns, then each definition's window from `view.get`. */
export function createViewListing(
  options: Options & { enabled: () => boolean },
) {
  return createScoped<ViewRow[]>(
    { ...options, id: 'attention.views' },
    async ({ transport, namespace, signal }) => {
      const names: string[] = [];
      let after: string | undefined;
      do {
        const page = await transport.execute(
          savedViewOperations.list,
          { namespace, ...(after === undefined ? {} : { after }) },
          { signal },
        );
        names.push(...page.names);
        after = page.next;
      } while (after !== undefined);
      return Promise.all(
        names.map(async (name, index): Promise<ViewRow> => {
          const builtIn = builtInViewNames.includes(name);
          if (index >= viewDetailLimit) return { name, builtIn };
          try {
            const view = await transport.execute(
              savedViewOperations.get,
              { namespace, name },
              { signal },
            );
            return {
              name,
              builtIn,
              ...(view.sinceSeconds === undefined
                ? {}
                : { sinceSeconds: view.sinceSeconds }),
            };
          } catch {
            return { name, builtIn };
          }
        }),
      );
    },
  );
}

/** One run of the enriched view, and what the exact-Run read said about it. */
export type EnrichedRow = {
  workflowId: string;
  runId: string;
  workflowType: string;
  detail:
    | { state: 'observed'; text: string }
    | { state: 'unavailable'; code: string }
    | { state: 'not-requested' };
};

/** The words for a run that has or has not closed, from its own describe answer. */
export function describeEnrichedRun(description: {
  status: string;
  startTime?: { seconds: string; nanos: number } | undefined;
  closeTime?: { seconds: string; nanos: number } | undefined;
}): string {
  if (description.closeTime === undefined) return 'Open, no close time yet';
  if (description.startTime === undefined) return 'Closed';
  const toMilliseconds = (time: { seconds: string; nanos: number }) =>
    Number(time.seconds) * 1000 + time.nanos / 1_000_000;
  const elapsed =
    toMilliseconds(description.closeTime) -
    toMilliseconds(description.startTime);
  return elapsed < 1000
    ? `Closed after ${Math.max(0, Math.round(elapsed))} ms`
    : `Closed after ${(elapsed / 1000).toFixed(1)} s`;
}

export type EnrichedView = {
  rows: EnrichedRow[];
  /** How many rows the page the view returned holds, which the caption weighs against the rows drawn. */
  pageSize: number;
};

/** `view.run` for the view behind the failed-runs row, asking for exact-Run details. */
export function createEnrichedView(
  options: Options & { enabled: () => boolean; view: string },
) {
  return createScoped<EnrichedView>(
    { ...options, id: 'attention.enrichment', key: () => options.view },
    async ({ transport, namespace, signal }) => {
      const run = await transport.execute(
        savedViewOperations.run,
        {
          namespace,
          name: options.view,
          pageSize: enrichmentMaximum,
          enrichment: { max: enrichmentMaximum },
        },
        { signal },
      );
      const rows = run.entries
        .slice(0, enrichmentMaximum)
        .map((entry): EnrichedRow => {
          const found = run.enriched.find(
            (item) => item.execution.runId === entry.execution.runId,
          );
          return {
            workflowId: entry.execution.workflowId,
            runId: entry.execution.runId,
            workflowType: entry.workflowType ?? '',
            detail:
              found === undefined
                ? { state: 'not-requested' }
                : found.state === 'observed'
                  ? {
                      state: 'observed',
                      text: describeEnrichedRun(found.description),
                    }
                  : { state: 'unavailable', code: found.code },
          };
        });
      return { rows, pageSize: run.entries.length };
    },
  );
}

import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import {
  describeDeployment,
  listDeployments,
  type DeploymentSummary,
} from '../../deployments/operations.js';
import {
  deploymentRow,
  type DeploymentRow,
  type Detail,
} from '../lib/deployment-rows.js';

export type InventoryStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** How many deployments one load reads and describes: two pages of the listing. */
export const pageSize = 50;
export const maximumPages = 2;
const concurrency = 6;

const failure = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: listDeployments.descriptor.id,
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * The deployments of a namespace: `deployment.list` for the names and their routing, then
 * `deployment.describe` for each, because which versions are draining is in the description only.
 * The rows are drawn once every description has answered or failed, so no row changes when one
 * arrives. A deployment whose description is refused still lists, with what its listing says.
 */
export function createDeploymentInventory(options: {
  transport: () => OperationTransport;
  namespace: () => string | undefined;
}) {
  let rows = $state.raw<DeploymentRow[]>([]);
  let status = $state<InventoryStatus>('idle');
  let error = $state.raw<OperationError | undefined>();
  let truncated = $state(false);
  let controller: AbortController | undefined;
  let generation = 0;

  async function load(): Promise<void> {
    const namespace = options.namespace();
    if (namespace === undefined) return;
    controller?.abort();
    const mine = ++generation;
    const mineController = new AbortController();
    controller = mineController;
    const { signal } = mineController;
    status = 'loading';
    error = undefined;
    truncated = false;
    try {
      const listed: DeploymentSummary[] = [];
      let cursor: string | undefined;
      for (let pages = 1; ; pages += 1) {
        const page = await options.transport().execute(
          listDeployments,
          {
            namespace,
            pageSize,
            ...(cursor === undefined ? {} : { cursor }),
          },
          { signal },
        );
        listed.push(...page.entries);
        if (page.cursor === undefined) break;
        if (pages >= maximumPages) {
          truncated = true;
          break;
        }
        cursor = page.cursor;
      }
      const details: Detail[] = Array.from({ length: listed.length }, () => ({
        kind: 'failed' as const,
        error: failure(undefined),
      }));
      let next = 0;
      const lane = async () => {
        for (;;) {
          const index = next++;
          const summary = listed[index];
          if (summary === undefined) return;
          try {
            details[index] = {
              kind: 'read',
              description: await options
                .transport()
                .execute(
                  describeDeployment,
                  { namespace, deployment: summary.name },
                  { signal },
                ),
            };
          } catch (cause) {
            if (signal.aborted) return;
            details[index] = { kind: 'failed', error: failure(cause) };
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(concurrency, listed.length) }, lane),
      );
      if (mine !== generation) return;
      rows = listed.map((summary, index) =>
        deploymentRow(summary, details[index] as Detail),
      );
      status = 'ready';
    } catch (cause) {
      if (mine !== generation) return;
      const detail = failure(cause);
      if (detail.code === 'CANCELED') return;
      error = detail;
      rows = [];
      status = 'failed';
    }
  }

  return {
    get rows() {
      return rows;
    },
    get status() {
      return status;
    },
    get error() {
      return error;
    },
    get truncated() {
      return truncated;
    },
    load,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

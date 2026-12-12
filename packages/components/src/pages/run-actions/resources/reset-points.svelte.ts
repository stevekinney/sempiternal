// The reset points of a run, ten History events at a time, as `workflow.reset-points` pages them.
// The first page is read when the page opens; later pages are read when a person asks for them, and
// a lookup reads on until the event it was asked about is among them. A page that fails stops the
// reading and is kept as the error it was, with the points already read.
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
  type WorkflowExecution,
} from 'sempiternal-web';
import { resetPageSize } from '../lib/reset.js';
import { discoverResetPoints, type ResetPoint } from '../operations.js';

const failureOf = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: discoverResetPoints.descriptor.id,
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

export function createResetPoints(options: {
  transport: () => OperationTransport;
  execution: () => WorkflowExecution;
}) {
  let points = $state.raw<ResetPoint[]>([]);
  let cursor = $state<string | undefined>();
  let settled = $state(false);
  let loading = $state(false);
  let error = $state.raw<OperationError | undefined>();
  let generation = 0;
  let current = '';

  async function page(next: string | undefined, mine: number) {
    loading = true;
    try {
      const answer = await options.transport().execute(discoverResetPoints, {
        execution: options.execution(),
        pageSize: resetPageSize,
        ...(next === undefined ? {} : { cursor: next }),
      });
      if (mine !== generation) return false;
      points = [...points, ...answer.points];
      cursor = answer.cursor;
      error = undefined;
      return true;
    } catch (cause) {
      if (mine !== generation) return false;
      error = failureOf(cause);
      return false;
    } finally {
      if (mine === generation) {
        loading = false;
        settled = true;
      }
    }
  }

  return {
    get points() {
      return points;
    },
    /** Whether the first page has answered, with points or with an error. */
    get settled() {
      return settled;
    },
    get loading() {
      return loading;
    },
    get error() {
      return error;
    },
    get hasMore() {
      return cursor !== undefined;
    },
    /** Reads the first page, again from the start when the run is not the one already read. */
    async start() {
      const key = JSON.stringify(options.execution());
      if (key === current) return;
      current = key;
      const mine = ++generation;
      points = [];
      cursor = undefined;
      settled = false;
      error = undefined;
      await page(undefined, mine);
    },
    async loadMore() {
      if (cursor === undefined || loading) return;
      await page(cursor, generation);
    },
    /** Reads on until the event is a point, or there is nothing more to read. */
    async reach(eventId: string) {
      while (
        !points.some((point) => point.boundary.eventId === eventId) &&
        cursor !== undefined &&
        error === undefined
      ) {
        if (loading) return;
        const next = cursor;
        if (!(await page(next, generation))) return;
      }
    },
    dispose() {
      generation += 1;
    },
  };
}

export type ResetPointsResource = ReturnType<typeof createResetPoints>;

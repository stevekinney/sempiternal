import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';

export type PagedListStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** What a paged read returns: some entries and, when more exist, the cursor for the next page. */
export type ListPage<Entry> = { entries: Entry[]; cursor?: string | undefined };

/**
 * Reads every page of a list, one request per page, and keeps the entries already read when a
 * later page fails. A follow-up page that fails (the gateway reports a cursor that did not advance
 * as `INVALID_RESPONSE`) therefore shows what was read together with the failure, and nothing here
 * reads the same cursor twice.
 */
export function createPagedList<Entry>(options: {
  operationId: string;
  transport: () => OperationTransport;
  readPage: (
    transport: OperationTransport,
    cursor: string | undefined,
    signal: AbortSignal,
  ) => Promise<ListPage<Entry>>;
  /** A ceiling on pages read, so a server that never ends a list cannot hold the page forever. */
  maximumPages?: number;
}) {
  const maximumPages = options.maximumPages ?? 100;
  let entries = $state.raw<Entry[]>([]);
  let status = $state<PagedListStatus>('idle');
  let error = $state.raw<OperationError | undefined>();
  let pagesRead = $state(0);
  let truncated = $state(false);
  let controller: AbortController | undefined;
  let generation = 0;

  const failure = (cause: unknown): OperationError =>
    cause instanceof TemporalOperationError
      ? cause.detail
      : {
          code: 'INTERNAL',
          operationId: options.operationId,
          message: 'The request could not be completed.',
          retry: 'unknown',
          outcome: 'not-dispatched',
        };

  async function load(): Promise<void> {
    controller?.abort();
    const mine = ++generation;
    const mineController = new AbortController();
    controller = mineController;
    status = 'loading';
    error = undefined;
    truncated = false;
    pagesRead = 0;
    let cursor: string | undefined;
    let first = true;
    try {
      for (;;) {
        const page = await options.readPage(
          options.transport(),
          cursor,
          mineController.signal,
        );
        if (mine !== generation) return;
        // Entries stay visible during a refresh until the first new page replaces them.
        entries = first ? page.entries : [...entries, ...page.entries];
        first = false;
        pagesRead += 1;
        if (page.cursor === undefined) break;
        if (pagesRead >= maximumPages) {
          truncated = true;
          break;
        }
        cursor = page.cursor;
      }
      status = 'ready';
    } catch (cause) {
      if (mine !== generation) return;
      const detail = failure(cause);
      if (detail.code === 'CANCELED') return;
      error = detail;
      // A refusal of access wipes what was read, and a failure on the first page leaves nothing
      // to show; a later page failing keeps the pages already read.
      if (
        detail.code === 'FORBIDDEN' ||
        detail.code === 'UNAUTHENTICATED' ||
        first
      )
        entries = [];
      status = 'failed';
    }
  }

  return {
    get entries() {
      return entries;
    },
    get status() {
      return status;
    },
    get error() {
      return error;
    },
    get pagesRead() {
      return pagesRead;
    },
    get truncated() {
      return truncated;
    },
    load,
    /**
     * Stops reading and forgets what was read. It runs when the page's scope changes or the page
     * goes away, so rows read for one namespace are never shown, or linked, under the next.
     */
    dispose() {
      generation += 1;
      controller?.abort();
      entries = [];
      status = 'idle';
      error = undefined;
      pagesRead = 0;
      truncated = false;
    },
  };
}

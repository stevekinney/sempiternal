import {
  namespaceOperations,
  operationCapabilitiesOperation,
  storedReceiptOperations,
  TemporalOperationError,
} from 'sempiternal-web';
import type {
  OperationError,
  OperationTransport,
  StoredStartReceipt,
} from 'sempiternal-web';
import {
  capabilityKind,
  type CapabilityEntry,
  type CapabilityKind,
} from '../../../lib/capability.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';

/** At most this many namespaces are read for receipts, and this many listing pages for each. */
export const maximumNamespaces = 25;
export const maximumReceiptPages = 20;

export type ReceiptJournalState =
  | { phase: 'loading' }
  /** The host has no receipt store, so no start receipts exist to read. */
  | { phase: 'missing'; kind: CapabilityKind }
  /** The host installed receipts but refuses this caller, or cannot say. */
  | {
      phase: 'held-back';
      kind: CapabilityKind;
      entry: CapabilityEntry;
      observedAt: number;
    }
  | {
      phase: 'ready';
      receipts: StoredStartReceipt[];
      /** Namespaces whose receipts could not be read, with why. */
      failures: { namespace: string; error: OperationError }[];
      namespaces: string[];
    }
  /** The namespaces themselves could not be listed. */
  | { phase: 'failed'; error: OperationError };

/** The wire error behind any failure, so the page can name its code and say what to do. */
export function operationErrorOf(
  cause: unknown,
  operationId: string,
): OperationError {
  if (cause instanceof TemporalOperationError) return cause.detail;
  return {
    code: 'UNAVAILABLE',
    operationId,
    message:
      cause instanceof Error ? cause.message : 'The request did not complete.',
    retry: 'unknown',
    outcome: 'unknown',
  };
}

/**
 * Reads the start receipts this host keeps. `receipt.list` needs a namespace and this page is
 * connection-level, so the namespaces come from `namespace.list` and each registered one is read
 * in turn. Whether the host keeps receipts at all comes from `connection.capabilities` first, so a
 * host without a receipt store is told apart from a failed read.
 */
export function createReceiptJournal(options: {
  transport: () => OperationTransport;
  connectionId: () => string;
}) {
  let state = $state.raw<ReceiptJournalState>({ phase: 'loading' });
  let generation = $state(0);

  async function load(signal: AbortSignal): Promise<ReceiptJournalState> {
    const transport = options.transport();
    let namespaces: string[];
    try {
      const page = await transport.execute(
        namespaceOperations.list,
        { pageSize: 200 },
        { signal },
      );
      namespaces = page.entries
        .filter((entry) => entry.namespaceInfo.state === 'registered')
        .map((entry) => entry.namespaceInfo.name)
        .sort()
        .slice(0, maximumNamespaces);
    } catch (cause) {
      if (signal.aborted) throw cause;
      return {
        phase: 'failed',
        error: operationErrorOf(cause, namespaceOperations.list.descriptor.id),
      };
    }
    const first = namespaces[0];
    if (first === undefined)
      return { phase: 'ready', receipts: [], failures: [], namespaces };

    try {
      const capabilities = await transport.execute(
        operationCapabilitiesOperation,
        {
          namespace: first,
          checks: [{ operation: 'receipt.list', input: { namespace: first } }],
        },
        { signal },
      );
      const entry = capabilities.checks.find(
        (check) => check.operation === 'receipt.list',
      );
      if (entry !== undefined) {
        const kind = capabilityKind(entry);
        if (kind === 'not-installed' || kind === 'host-configuration')
          return { phase: 'missing', kind };
        if (
          kind === 'unauthenticated' ||
          kind === 'forbidden' ||
          kind === 'invalid-input' ||
          kind === 'unsupported' ||
          kind === 'disabled' ||
          kind === 'runtime-forbidden'
        )
          return {
            phase: 'held-back',
            kind,
            entry,
            observedAt: capabilities.observedAt,
          };
      }
    } catch (cause) {
      if (signal.aborted) throw cause;
      return {
        phase: 'failed',
        error: operationErrorOf(
          cause,
          operationCapabilitiesOperation.descriptor.id,
        ),
      };
    }

    // Each namespace is read together with the others, and its own pages one after another (a page
    // needs the cursor of the one before). The results are joined in the namespaces' order, so the
    // list is the same whichever read finishes first.
    const reads = await Promise.all(
      namespaces.map(async (namespace) => {
        const found: StoredStartReceipt[] = [];
        try {
          let after: string | undefined;
          for (
            let pageNumber = 0;
            pageNumber < maximumReceiptPages;
            pageNumber += 1
          ) {
            const page = await transport.execute(
              storedReceiptOperations.list,
              {
                namespace,
                limit: 100,
                ...(after === undefined ? {} : { after }),
              },
              { signal },
            );
            found.push(...page.receipts);
            if (page.cursor === undefined) break;
            after = page.cursor;
          }
          return { namespace, found, failure: undefined };
        } catch (cause) {
          if (signal.aborted) throw cause;
          return {
            namespace,
            found,
            failure: operationErrorOf(
              cause,
              storedReceiptOperations.list.descriptor.id,
            ),
          };
        }
      }),
    );
    const receipts = reads.flatMap((read) => read.found);
    const failures = reads.flatMap((read) =>
      read.failure === undefined
        ? []
        : [{ namespace: read.namespace, error: read.failure }],
    );
    return { phase: 'ready', receipts, failures, namespaces };
  }

  return {
    get state(): ReceiptJournalState {
      return state;
    },
    /** Reads again, for example after a command the page sent. */
    refresh(): void {
      generation += 1;
    },
    /** Starts reading and restarts on a scope change; call it from an `$effect` and return its result. */
    activate(): () => void {
      void generation;
      void scopeKeyOf(options.transport(), {
        connectionId: options.connectionId(),
      });
      state = { phase: 'loading' };
      const controller = new AbortController();
      load(controller.signal).then(
        (next) => {
          if (!controller.signal.aborted) state = next;
        },
        () => {
          // Aborted by a scope change or unmount; the next activation owns the state.
        },
      );
      return () => controller.abort();
    },
  };
}

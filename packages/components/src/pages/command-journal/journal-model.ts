import type { RecoveryReceipt, StoredStartReceipt } from 'temporal-web';
import type { StatusTextSegment } from '../../components/status-text.svelte';
import { localTime } from '../../lib/time.js';
import type { TabCommand } from '../../resources/tab-command-history.svelte.js';

/** Where a journal entry leads. Each is resolved through the host's link builders, or shown as text. */
export type JournalLink =
  | { page: 'run-now'; namespace: string; workflowId: string; runId: string }
  | { page: 'executions'; namespace: string; query?: string }
  | { page: 'batches'; namespace: string; jobId: string }
  | { page: 'attention'; namespace: string };

export type JournalTarget = { label: string; code: string; link?: JournalLink };

type WriteReceipt = Extract<
  RecoveryReceipt,
  { operation: 'workflow.update' | 'batch.start' | 'batch.stop' }
>;

export type JournalEntry = {
  id: string;
  /** Milliseconds since the epoch. A host receipt records no time, so it has none. */
  at?: number;
  title: string;
  /** The status word the badge shows. */
  state: string;
  detail: string;
  /** The same sentence with status words as inline badges, when it names one. */
  detailSegments?: StatusTextSegment[];
  /** Who keeps this record: a receipt the host holds, or only this tab. */
  source: 'host-receipt' | 'this-app';
  /** Set for a start the host holds a receipt for, and whether the receipt names the run. */
  hostReceipt?: { runRecorded: boolean };
  targets: JournalTarget[];
  /** What `receipt.reconcile` needs, when the command has an identity to look up. */
  reconcile?: RecoveryReceipt;
  /** For Updates and batch writes: the exact identity `receipt.inspect-write` reads. */
  write?: {
    receipt: WriteReceipt;
    identity: { term: string; definition: string }[];
  };
  namespace?: string;
};

export type JournalFilter = 'all' | 'open' | 'rejected';

/** The state words of an entry that has not been seen in Temporal yet. */
export const notYetObservedStates: readonly string[] = [
  'Not yet observed',
  'Started',
  'Unknown',
  'Unconfirmed',
];

export function matchesFilter(
  entry: JournalEntry,
  filter: JournalFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'open') return notYetObservedStates.includes(entry.state);
  return entry.state === 'Rejected';
}

/** The Executions search that finds one Workflow by its ID. */
export const workflowIdQuery = (workflowId: string) =>
  `WorkflowId = '${workflowId.replaceAll("'", "\\'")}'`;

const lastSix = (runId: string) => `…${runId.slice(-6)}`;

export function entryFromStartReceipt(
  receipt: StoredStartReceipt,
  connectionId: string,
): JournalEntry {
  const runId =
    receipt.acceptance.state === 'accepted'
      ? receipt.acceptance.runId
      : undefined;
  const accepted = runId !== undefined;
  return {
    id: `receipt:${receipt.namespace}:${receipt.operationId}`,
    title: `Start ${receipt.workflowId}`,
    state: accepted ? 'Accepted' : 'Unconfirmed',
    detail: accepted
      ? 'Accepted. The receipt records the run that accepted it.'
      : 'The receipt never recorded which run accepted this start, so it is unconfirmed. The request may or may not have reached Temporal.',
    source: 'host-receipt',
    hostReceipt: { runRecorded: accepted },
    targets: [
      {
        label: 'Namespace',
        code: receipt.namespace,
        link: { page: 'attention', namespace: receipt.namespace },
      },
      accepted
        ? {
            label: 'Run',
            code: receipt.workflowId,
            link: {
              page: 'run-now',
              namespace: receipt.namespace,
              workflowId: receipt.workflowId,
              runId,
            },
          }
        : {
            label: 'Workflow',
            code: receipt.workflowId,
            link: {
              page: 'executions',
              namespace: receipt.namespace,
              query: workflowIdQuery(receipt.workflowId),
            },
          },
    ],
    namespace: receipt.namespace,
    reconcile: {
      operation: 'workflow.start',
      namespace: receipt.namespace,
      workflowId: receipt.workflowId,
      requestId: receipt.requestId,
      ...(accepted
        ? {
            execution: {
              kind: 'workflow-execution' as const,
              connectionId,
              namespace: receipt.namespace,
              workflowId: receipt.workflowId,
              runId,
            },
          }
        : {}),
    },
  };
}

function stateOfCommand(command: TabCommand): string {
  if (command.status === 'pending') return 'Started';
  if (command.status === 'success') return 'Not yet observed';
  const error = command.error;
  if (error === undefined) return 'Failed';
  if (error.code === 'UNKNOWN_OUTCOME' || error.outcome === 'unknown')
    return 'Unknown';
  if (error.outcome === 'rejected' || error.outcome === 'not-dispatched')
    return 'Rejected';
  return 'Failed';
}

/** The sentence after a quoted message closes the quote, so the message gives up its own full stop. */
const withoutFinalStop = (message: string) => message.replace(/\.+$/, '');

function detailOfCommand(command: TabCommand, state: string): string {
  if (command.status === 'pending')
    return 'Sent. Waiting for Temporal to answer.';
  const kept = command.receipt;
  if (command.status === 'success') {
    if (command.operation === 'workflow.update' && kept !== undefined)
      return 'Accepted by the workflow. The host kept a receipt for this exact-Run Update before it sent it, and updated the receipt once Temporal accepted it.';
    if (command.operation === 'batch.start' && kept !== undefined)
      return 'Applied from a reviewed plan. The host kept a receipt for this batch start before it sent it, and updated it once Temporal accepted it.';
    if (command.operation === 'workflow.signal')
      return "Accepted. Waiting to see the signal in the run's history.";
    return 'Accepted. Waiting to see the effect in Temporal.';
  }
  const message = command.error?.message ?? 'The command failed.';
  if (state === 'Unknown') {
    if (
      command.operation === 'batch.start' ||
      command.operation === 'batch.stop'
    )
      return `Outcome unknown: ${message} The host journaled the write before it sent it, and the receipt was never marked accepted. Reconcile before sending it again.`;
    return `Outcome unknown: ${message} Check what Temporal shows before retrying.`;
  }
  if (state === 'Rejected')
    return command.operation === 'workflow.update'
      ? `Rejected by the workflow's validator: "${withoutFinalStop(message)}". A rejected write leaves no receipt and no event; only this app records it.`
      : `Rejected: ${message} A rejected command can leave no event, so only this app records it.`;
  return `Failed: ${message}`;
}

function targetsOfReceipt(
  receipt: RecoveryReceipt | undefined,
): JournalTarget[] {
  if (receipt === undefined) return [];
  if (receipt.operation === 'workflow.start')
    return [
      {
        label: 'Workflow',
        code: receipt.workflowId,
        link: {
          page: 'executions',
          namespace: receipt.namespace,
          query: workflowIdQuery(receipt.workflowId),
        },
      },
    ];
  if (receipt.operation === 'batch.start' || receipt.operation === 'batch.stop')
    return [
      {
        label: 'Batch',
        code: receipt.jobId,
        link: {
          page: 'batches',
          namespace: receipt.namespace,
          jobId: receipt.jobId,
        },
      },
    ];
  const { execution } = receipt;
  return [
    {
      label: 'Run',
      code: execution.workflowId,
      link: {
        page: 'run-now',
        namespace: execution.namespace,
        workflowId: execution.workflowId,
        runId: execution.runId,
      },
    },
  ];
}

function writeOf(receipt: RecoveryReceipt | undefined): JournalEntry['write'] {
  if (receipt === undefined) return undefined;
  if (receipt.operation === 'workflow.update')
    return {
      receipt,
      identity: [
        {
          term: 'Exact Run',
          definition: `${receipt.execution.namespace} / ${receipt.execution.workflowId} / run ${lastSix(receipt.execution.runId)}`,
        },
        { term: 'Update ID', definition: receipt.updateId },
      ],
    };
  if (receipt.operation === 'batch.start' || receipt.operation === 'batch.stop')
    return {
      receipt,
      identity: [
        { term: 'Namespace', definition: receipt.namespace },
        { term: 'Job ID', definition: receipt.jobId },
      ],
    };
  return undefined;
}

export function entryFromTabCommand(command: TabCommand): JournalEntry {
  const { receipt } = command;
  const namespace =
    command.namespace ??
    (receipt === undefined
      ? undefined
      : 'namespace' in receipt
        ? receipt.namespace
        : receipt.execution.namespace);
  const state = stateOfCommand(command);
  const write = writeOf(receipt);
  return {
    id: `tab:${command.id}`,
    at: command.at,
    title: command.title,
    state,
    detail: detailOfCommand(command, state),
    ...(state === 'Unknown' && command.operation === 'workflow.terminate'
      ? {
          detailSegments: [
            `Outcome unknown: ${command.error?.message ?? 'The command failed.'} Check what Temporal shows before retrying; the run may already be `,
            { status: 'Terminated' },
            '.',
          ],
        }
      : {}),
    source: 'this-app',
    targets: targetsOfReceipt(receipt),
    ...(receipt === undefined ? {} : { reconcile: receipt }),
    ...(write === undefined ? {} : { write }),
    ...(namespace === undefined ? {} : { namespace }),
  };
}

/** Newest first. Entries without a recorded time follow the dated ones in the order the host listed them. */
export function orderEntries(entries: readonly JournalEntry[]): JournalEntry[] {
  return [
    ...entries
      .filter((entry) => entry.at !== undefined)
      .sort((left, right) => (right.at ?? 0) - (left.at ?? 0)),
    ...entries.filter((entry) => entry.at === undefined),
  ];
}

export function timeLabels(entry: JournalEntry): {
  datetime: string;
  timestamp: string;
} {
  return entry.at === undefined
    ? { datetime: '', timestamp: 'Time not recorded' }
    : {
        datetime: new Date(entry.at).toISOString(),
        timestamp: localTime(entry.at, false),
      };
}

/** `connection.capabilities` says the receipt operations are missing on this host. */
export const receiptStoreMissing = (kind: string) =>
  kind === 'not-installed' || kind === 'host-configuration';

/** 'timed-out' becomes 'Timed out', the word the status badges use. */
export function statusWord(name: string): string {
  const spaced = name.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export type ReconcileView = {
  title: string;
  body: StatusTextSegment[];
  link?: JournalLink & { label: string };
};

type ReconcileResult = {
  state: string;
  reason?: string;
  workflow?: {
    status: string;
    execution: { namespace: string; workflowId: string; runId: string };
  };
  update?: {
    stage: string;
    updateId: string;
    execution: { workflowId: string };
  };
  batch?: {
    jobId: string;
    state: string;
    totalOperationCount: string;
    completeOperationCount: string;
    failureOperationCount: string;
  };
};

const count = (value: string): string => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed.toLocaleString('en-US') : value;
};

/**
 * What a batch read shows: the counts with thousands separators, a failure count only when there
 * is one, and, for a stop that finds the batch already completed, that the stop may have had
 * nothing to do.
 */
function batchSentence(
  batch: NonNullable<ReconcileResult['batch']>,
  stopped: boolean,
): string {
  const failed = Number(batch.failureOperationCount);
  const counts = `${count(batch.completeOperationCount)} of ${count(batch.totalOperationCount)} handled${failed > 0 ? `, ${count(batch.failureOperationCount)} failed` : ''}`;
  const sentence = `Batch ${batch.jobId} is ${batch.state}: ${counts}.`;
  return stopped && batch.state === 'completed'
    ? `${sentence} It had already finished before the stop was journaled, so the stop may have had nothing to do.`
    : sentence;
}

/** The words for a `receipt.reconcile` answer: what Temporal shows now, never proof of cause. */
export function describeReconciliation(
  result: ReconcileResult,
  receipt: RecoveryReceipt,
): ReconcileView {
  if (result.state === 'unresolved') {
    if (
      result.reason === 'missing-run-id' &&
      receipt.operation === 'workflow.start'
    )
      return {
        title: 'Unresolved: no run ID',
        body: [
          'The receipt never recorded which run accepted the start, so there is no exact run to read. Search the Workflow ID in Executions to see whether a run exists.',
        ],
        link: {
          label: `Search ${receipt.workflowId}`,
          page: 'executions',
          namespace: receipt.namespace,
          query: workflowIdQuery(receipt.workflowId),
        },
      };
    return {
      title: 'Unresolved: not found',
      body: [
        receipt.operation === 'workflow.update'
          ? 'Temporal has no update with this ID on that run. That fits a rejection by the validator, which records no event.'
          : 'Temporal has no record that matches this receipt.',
      ],
    };
  }
  if (result.state === 'observed-run' && result.workflow !== undefined) {
    const { status, execution } = result.workflow;
    const open = status === 'running';
    return {
      title: `Temporal shows the run ${open ? 'open' : 'closed'}`,
      body: [
        `Run ${execution.workflowId} ${lastSix(execution.runId)} is ${open ? 'open and' : 'closed as'} `,
        { status: statusWord(status) },
        '.',
      ],
      link: {
        label: 'Open the run',
        page: 'run-now',
        namespace: execution.namespace,
        workflowId: execution.workflowId,
        runId: execution.runId,
      },
    };
  }
  if (result.state === 'observed-update' && result.update !== undefined) {
    const { stage, updateId, execution } = result.update;
    return {
      title: `Temporal shows the update ${stage}`,
      body: [`Update ${updateId} on ${execution.workflowId} is ${stage}.`],
      ...(receipt.operation === 'workflow.update'
        ? {
            link: {
              label: 'Open the run',
              page: 'run-now' as const,
              namespace: receipt.execution.namespace,
              workflowId: receipt.execution.workflowId,
              runId: receipt.execution.runId,
            },
          }
        : {}),
    };
  }
  if (result.state === 'observed-batch' && result.batch !== undefined) {
    const { batch } = result;
    return {
      title: `Temporal shows the batch ${batch.state}`,
      body: [batchSentence(batch, receipt.operation === 'batch.stop')],
      ...(receipt.operation === 'batch.start' ||
      receipt.operation === 'batch.stop'
        ? {
            link: {
              label: 'Open the batch',
              page: 'batches' as const,
              namespace: receipt.namespace,
              jobId: batch.jobId,
            },
          }
        : {}),
    };
  }
  return {
    title: 'Temporal returned an answer this page cannot read',
    body: ['Reload the page and check again.'],
  };
}

/** What `receipt.inspect-write` can say, in the host's own words. */
export const writeReceiptCopy = {
  prepared: {
    label: 'Prepared',
    body: 'The host wrote this receipt before it sent the write. It does not show that Temporal received it.',
  },
  accepted: {
    label: 'Accepted',
    body: 'Temporal acknowledged the write and the host recorded that. This is the host’s own record, not Temporal’s.',
  },
  'not-found': {
    label: 'No receipt',
    body: 'The host holds no receipt for this write. A rejected write, or one refused before it was sent, leaves none, so this does not say the request never left.',
  },
} as const;

export const digestNote =
  'The host keeps an input digest with the receipt and compares it on a repeat. Inspecting a receipt does not return it.';

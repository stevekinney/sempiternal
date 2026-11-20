import { z } from 'zod';
import { referenceKey, runIdSchema } from './references.js';
import { encodeHistoryEvent, isHistoryClose } from './history-events.js';
import { inspectFailure } from './failure.js';
import type { TemporalFailure } from './failure.js';
import type { WorkflowExecution } from './references.js';
import type { HistoryEvent, HistoryPage } from './workflow.js';
import { base64ToBytes, wireRecordSchema } from './wire.js';
import type { Decimal, WireRecord, WireValue } from './wire.js';

type AttributeField<Event extends HistoryEvent> = Event extends {
  attributes: WireRecord;
}
  ? keyof Event['attributes']
  : never;

const causalFields = new Set<string>([
  'scheduledEventId',
  'startedEventId',
  'initiatedEventId',
  'workflowTaskCompletedEventId',
  'latestCancelRequestedEventId',
  'acceptedEventId',
  'acceptedRequestSequencingEventId',
  'rejectedRequestSequencingEventId',
  'requestedEventId',
] satisfies AttributeField<HistoryEvent>[]);

export type HistoryGap = { from: Decimal; through: Decimal };
export type HistoryIndex = {
  execution: WorkflowExecution;
  events: readonly HistoryEvent[];
  byId: ReadonlyMap<Decimal, HistoryEvent>;
  predecessors: ReadonlyMap<Decimal, readonly Decimal[]>;
  gaps: readonly HistoryGap[];
  truncated: boolean;
  source?: HistoryPage['source'];
  cursor?: string;
  receiptTime?: number;
};

export function emptyHistory(execution: WorkflowExecution): HistoryIndex {
  return {
    execution,
    events: [],
    byId: new Map(),
    predecessors: new Map(),
    gaps: [],
    truncated: false,
  };
}

function compareIds(left: string, right: string) {
  return (
    left.length - right.length || (left < right ? -1 : left > right ? 1 : 0)
  );
}

function record(value: WireValue | undefined): WireRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
}

function sameWireValue(
  left: WireValue | undefined,
  right: WireValue | undefined,
): boolean {
  if (left === right) return true;
  if (Array.isArray(left))
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, position) => sameWireValue(value, right[position]))
    );
  const leftRecord = record(left);
  const rightRecord = record(right);
  if (!leftRecord || !rightRecord) return false;
  const fields = Object.entries(leftRecord).filter(
    ([, value]) => value !== undefined,
  );
  return (
    fields.length ===
      Object.values(rightRecord).filter((value) => value !== undefined)
        .length &&
    fields.every(
      ([key, value]) =>
        Object.hasOwn(rightRecord, key) &&
        sameWireValue(value, rightRecord[key]),
    )
  );
}

function attributes(event: HistoryEvent): WireRecord | undefined {
  return event.attributes ?? undefined;
}

/** Read exact run links from the recorded start and close events in this sample. */
export function recordedRunLineage(index: HistoryIndex) {
  const start = index.byId.get('1');
  const started =
    start?.type === 'workflow-execution-started' ? start.attributes : undefined;
  const link = (
    runId: WireValue | undefined,
    event: HistoryEvent | undefined,
  ) => {
    const parsed = runIdSchema.safeParse(runId);
    return event && parsed.success
      ? {
          execution: { ...index.execution, runId: parsed.data },
          eventId: event.eventId,
        }
      : undefined;
  };
  const last = index.events.at(-1);
  const transition =
    last &&
    (last.type === 'workflow-execution-continued-as-new' ||
      last.type === 'workflow-execution-completed' ||
      last.type === 'workflow-execution-failed' ||
      last.type === 'workflow-execution-timed-out')
      ? last.attributes
      : undefined;
  return {
    first: link(started?.firstExecutionRunId, start),
    original: link(started?.originalExecutionRunId, start),
    previous: link(started?.continuedExecutionRunId, start),
    next: link(transition?.newExecutionRunId, last),
    initiator:
      typeof started?.initiator === 'number' ? started.initiator : undefined,
    cronSchedule:
      typeof started?.cronSchedule === 'string'
        ? started.cronSchedule
        : undefined,
  };
}

/** Merge an ordered history page and index recorded causal references. */
export function appendHistory(
  index: HistoryIndex,
  page: HistoryPage,
  retention: number,
  receiptTime = Date.now(),
): HistoryIndex {
  if (!Number.isSafeInteger(retention) || retention < 1)
    throw new RangeError('History retention must be a positive integer');
  if (
    referenceKey(index.execution) !== referenceKey(page.execution) ||
    (index.source && index.source !== page.source)
  ) {
    throw new Error('History page provenance does not match the index');
  }
  if (
    page.entries.some(
      (event, position) =>
        position > 0 &&
        compareIds(page.entries[position - 1]!.eventId, event.eventId) >= 0,
    )
  ) {
    throw new Error('History page was not ordered by increasing event ID');
  }
  const replacement = page.entries.find((event) => {
    const prior = index.byId.get(event.eventId);
    return prior !== undefined && !sameWireValue(prior, event);
  })?.eventId;
  const last = page.entries.at(-1);
  const terminal = last && isHistoryClose(last) ? last.eventId : undefined;
  // Temporal can expose transient Workflow Task events and later reuse their
  // IDs. A replacement invalidates the old suffix from that ID onward. A
  // terminal event also proves the run has no events after its ID.
  const history = new Map(index.byId);
  if (replacement !== undefined || terminal !== undefined) {
    for (const id of history.keys()) {
      if (
        (replacement !== undefined && compareIds(id, replacement) >= 0) ||
        (terminal !== undefined && compareIds(id, terminal) > 0)
      )
        history.delete(id);
    }
  }
  for (const event of page.entries) {
    if (!history.has(event.eventId)) history.set(event.eventId, event);
  }
  const sorted = [...history.values()].sort((left, right) =>
    compareIds(left.eventId, right.eventId),
  );
  const events = sorted.slice(-retention);
  const truncated = index.truncated || sorted.length > events.length;
  const byId = new Map(events.map((event) => [event.eventId, event]));
  const predecessors = new Map<Decimal, readonly Decimal[]>();
  const gaps: HistoryGap[] = [];
  const previousFloor =
    index.truncated && index.events[0] ? BigInt(index.events[0].eventId) : 1n;
  const retentionFloor = events[0] ? BigInt(events[0].eventId) : previousFloor;
  // A gap in discarded history requires a fresh traversal. Retain just its
  // first range so the gap evidence stays bounded with the retained window.
  let discardedGap = index.gaps.find(
    ({ through }) =>
      BigInt(through) < previousFloor &&
      (terminal === undefined || compareIds(through, terminal) < 0),
  );
  let expected = previousFloor;
  for (const event of sorted) {
    const id = BigInt(event.eventId);
    if (id < expected) continue;
    if (id > expected) {
      const gap = { from: expected.toString(), through: (id - 1n).toString() };
      if (id <= retentionFloor) discardedGap ??= gap;
      else gaps.push(gap);
    }
    expected = id + 1n;
  }
  if (discardedGap) gaps.unshift(discardedGap);
  for (const event of events) {
    const refs = Object.entries(attributes(event) ?? {}).flatMap(
      ([key, value]) =>
        causalFields.has(key) &&
        typeof value === 'string' &&
        /^[1-9][0-9]*$/.test(value)
          ? [value]
          : [],
    );
    if (refs.length) predecessors.set(event.eventId, [...new Set(refs)]);
  }
  return {
    execution: index.execution,
    events,
    byId,
    predecessors,
    gaps,
    truncated,
    source: page.source,
    cursor: page.cursor,
    receiptTime,
  };
}

export type DiagnosticEvidence = {
  origin:
    | 'history'
    | 'describe'
    | 'visibility'
    | 'application-query'
    | 'external-provider';
  receivedAt: number;
  execution: WorkflowExecution;
  eventId?: Decimal;
};

/** Read recorded failure and timeout data from the supplied history sample. */
export function observedFailures(index: HistoryIndex) {
  return index.events.flatMap((event) => {
    const details = attributes(event);
    if (!details || index.receiptTime === undefined) return [];
    const raw = record(details.failure);
    const failure = raw ? inspectFailure(raw) : undefined;
    const timeout =
      failure?.info.type === 'timeout'
        ? (failure.info.attributes.timeoutType ?? details.timeoutType)
        : details.timeoutType;
    if (!failure && typeof timeout !== 'number') return [];
    const chain: TemporalFailure[] = [];
    let current = failure;
    while (current) {
      chain.push(current);
      current = current.cause;
    }
    return [
      {
        chain,
        timeoutType: typeof timeout === 'number' ? timeout : undefined,
        evidence: {
          origin: 'history' as const,
          receivedAt: index.receiptTime,
          execution: index.execution,
          eventId: event.eventId,
        },
        source: index.source,
      },
    ];
  });
}

const pendingCollection = z.array(wireRecordSchema).default([]);

/** Read pending work from Describe, where Temporal reports the current attempt. */
export function observedPendingWork(
  observation: WireRecord,
  execution: WorkflowExecution,
  receivedAt: number,
) {
  const evidence: DiagnosticEvidence = {
    origin: 'describe',
    execution,
    receivedAt,
  };
  return {
    evidence,
    activities: pendingCollection.parse(observation.pendingActivities),
    children: pendingCollection.parse(observation.pendingChildren),
    workflowTask: wireRecordSchema
      .optional()
      .parse(observation.pendingWorkflowTask),
    nexus: pendingCollection.parse(observation.pendingNexusOperations),
  };
}

type WorkflowReadSuggestion =
  | {
      operationId: 'workflow.describe';
      input: { selector: WorkflowExecution };
      reason: 'missing' | 'stale';
      evidence?: DiagnosticEvidence;
    }
  | {
      operationId: 'history.page';
      input: { execution: WorkflowExecution; cursor?: string };
      reason: 'missing' | 'stale' | 'incomplete' | 'gap' | 'truncated';
      evidence?: DiagnosticEvidence;
    };

/** Suggest finite reads from supplied exact-run receipts without issuing a request. */
export function suggestWorkflowReads(options: {
  execution: WorkflowExecution;
  describe?: Pick<DiagnosticEvidence, 'execution' | 'receivedAt'>;
  history?: HistoryIndex;
  now: number;
  maxAgeMs: number;
}): readonly WorkflowReadSuggestion[] {
  const { execution, describe, history, now, maxAgeMs } = options;
  if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0)
    throw new RangeError(
      'Use a finite observation clock and nonnegative maximum age.',
    );

  const key = referenceKey(execution);
  const reads: WorkflowReadSuggestion[] = [];
  const stale = (receivedAt: number) => now - receivedAt > maxAgeMs;
  if (!describe || referenceKey(describe.execution) !== key) {
    reads.push({
      operationId: 'workflow.describe',
      input: { selector: execution },
      reason: 'missing',
    });
  } else if (stale(describe.receivedAt)) {
    reads.push({
      operationId: 'workflow.describe',
      input: { selector: execution },
      reason: 'stale',
      evidence: {
        origin: 'describe',
        execution,
        receivedAt: describe.receivedAt,
      },
    });
  }

  if (
    !history ||
    referenceKey(history.execution) !== key ||
    history.receiptTime === undefined
  ) {
    reads.push({
      operationId: 'history.page',
      input: { execution },
      reason: 'missing',
    });
    return reads;
  }
  const reason = history.gaps.length
    ? 'gap'
    : history.truncated
      ? 'truncated'
      : stale(history.receiptTime)
        ? 'stale'
        : history.cursor
          ? 'incomplete'
          : undefined;
  if (reason)
    reads.push({
      operationId: 'history.page',
      input:
        reason === 'incomplete'
          ? { execution, cursor: history.cursor }
          : { execution },
      reason,
      evidence: {
        origin: 'history',
        execution,
        receivedAt: history.receiptTime,
      },
    });
  return reads;
}

export type ReplayMetadata = {
  workflowBundle: string;
  dataConverter: string;
  sdkVersion: string;
};

/** Export a complete, unmodified encoded history with replay configuration provenance. */
export function exportEncodedHistory(
  index: HistoryIndex,
  metadata: ReplayMetadata,
) {
  if (
    !index.events.length ||
    index.truncated ||
    index.gaps.length ||
    index.cursor
  ) {
    throw new Error(
      'Encoded history export requires a complete, gap-free snapshot',
    );
  }
  return {
    version: 1 as const,
    mode: 'encoded' as const,
    execution: index.execution,
    source: index.source,
    observedAt: index.receiptTime,
    metadata,
    history: { events: index.events.map(encodeHistoryEvent) },
  };
}

function taskIssueKeywords(
  reported: WireRecord | undefined,
): string[] | undefined {
  const encoding = record(reported?.metadata)?.encoding;
  const data = reported?.data;
  if (typeof encoding !== 'string' || typeof data !== 'string') return;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    if (decoder.decode(base64ToBytes(encoding)) !== 'json/plain') return;
    const decoded: unknown = JSON.parse(decoder.decode(base64ToBytes(data)));
    if (
      Array.isArray(decoded) &&
      decoded.every((entry) => typeof entry === 'string')
    )
      return decoded;
  } catch {
    // The original payload still records what Visibility returned.
  }
}

/** Preserve the server's reported problem payload and its system keyword list. */
export function observedTaskIssues(
  observation: WireRecord,
  execution: WorkflowExecution,
  receivedAt: number,
) {
  const attributes = record(observation.searchAttributes);
  const fields = record(attributes?.indexedFields);
  const evidence: DiagnosticEvidence = {
    origin: 'visibility',
    receivedAt,
    execution,
  };
  const reported = record(fields?.TemporalReportedProblems);
  const keywords = taskIssueKeywords(reported);
  return {
    evidence,
    reported,
    keywords,
    category: keywords
      ?.find((keyword) => keyword.startsWith('category='))
      ?.slice('category='.length),
    cause: keywords
      ?.find((keyword) => keyword.startsWith('cause='))
      ?.slice('cause='.length),
  };
}

/** Keep the server's authenticated principal separate from a recorded client identity string. */
export function recordedAttribution(
  event: HistoryEvent,
  execution: WorkflowExecution,
  receivedAt: number,
) {
  const eventAttributes = attributes(event);
  const principal = record(event.metadata.principal);
  const clientIdentity =
    typeof eventAttributes?.identity === 'string'
      ? eventAttributes.identity
      : undefined;
  const evidence: DiagnosticEvidence = {
    origin: 'history',
    execution,
    receivedAt,
    eventId: event.eventId,
  };
  return {
    evidence,
    principal,
    clientIdentity,
    principalAvailable: principal !== undefined,
  };
}

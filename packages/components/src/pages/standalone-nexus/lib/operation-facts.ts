// What the page says about a standalone Nexus operation, derived from `standalone-nexus.describe`
// alone. The gateway returns a few typed fields (status, state, attempt) and the rest of what
// Temporal reported as an untyped `observation` record, so every read of it here tolerates a
// field that is missing, partial or of another type.
import {
  asRecord,
  clockOrDate,
  formatDuration,
  wireMilliseconds,
  wireTimestamp,
} from './wire-time.js';
import type { OperationDescription, OperationInfo } from '../operations.js';

export type OperationPhase =
  | 'scheduled'
  | 'backing-off'
  | 'running'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'terminated'
  | 'timed-out'
  | 'unknown';

/** Where the operation is, from its status and, while it is open, its state. */
export function operationPhase(info: OperationInfo): OperationPhase {
  switch (info.status) {
    case 'completed':
    case 'failed':
    case 'canceled':
    case 'terminated':
      return info.status;
    case 'timed-out':
      return 'timed-out';
    case 'running':
      switch (info.state) {
        case 'scheduled':
          return 'scheduled';
        case 'backing-off':
          return 'backing-off';
        case 'blocked':
          return 'blocked';
        case 'started':
          return 'running';
        default:
          return 'unknown';
      }
    default:
      return 'unknown';
  }
}

export const isOpen = (phase: OperationPhase) =>
  phase === 'scheduled' ||
  phase === 'backing-off' ||
  phase === 'running' ||
  phase === 'blocked';

export const isClosed = (phase: OperationPhase) =>
  phase === 'completed' ||
  phase === 'failed' ||
  phase === 'canceled' ||
  phase === 'terminated' ||
  phase === 'timed-out';

export type StatusLook = {
  word: string;
  dot: 'success' | 'danger' | 'warning' | 'info' | 'pending' | 'neutral';
};

export const phaseLooks: Record<OperationPhase, StatusLook> = {
  scheduled: { word: 'Scheduled', dot: 'pending' },
  'backing-off': { word: 'Backing off', dot: 'pending' },
  running: { word: 'Running', dot: 'info' },
  blocked: { word: 'Blocked', dot: 'warning' },
  completed: { word: 'Completed', dot: 'success' },
  failed: { word: 'Failed', dot: 'danger' },
  canceled: { word: 'Canceled', dot: 'neutral' },
  terminated: { word: 'Terminated', dot: 'neutral' },
  'timed-out': { word: 'Timed out', dot: 'warning' },
  unknown: { word: 'Unknown', dot: 'neutral' },
};

const cancellationWords: Record<string, string> = {
  scheduled: 'requested, not yet delivered',
  'backing-off': 'requested, being retried',
  succeeded: 'delivered to the handler',
  failed: 'could not be delivered',
  'timed-out': 'timed out before it was delivered',
  blocked: 'blocked',
};

export type Headline = {
  value: string;
  dot: StatusLook['dot'];
  word: string;
  caveat?: string;
};

/** Attempts made so far, as Temporal reports them; the gateway leaves it in the untyped record. */
export function attemptsMade(info: OperationInfo): number {
  const value = info.observation.attempt;
  return typeof value === 'number' && value > 0 ? value : 0;
}

/** The last failed attempt's message, which Temporal reports with the open operation. */
export const lastFailureMessage = (
  description: OperationDescription,
): string | undefined =>
  description.lastAttemptFailure?.message ??
  description.info.lastAttemptFailure?.message;

/** The one focal value of the page and the words around it. */
export function headline(
  description: OperationDescription,
  now = Date.now(),
): Headline {
  const { info } = description;
  const observation = info.observation;
  const phase = operationPhase(info);
  const look = phaseLooks[phase];
  const message = lastFailureMessage(description);
  // A closed operation's last error is already in its History and its Result card, so the
  // spotlight says it only while the operation is open and the error is the news.
  const lastError =
    message === undefined || message === '' || isClosed(phase)
      ? undefined
      : `Last error: "${message}"`;
  const cancellation = info.cancellationInfo;
  const cancelNote =
    cancellation === undefined
      ? undefined
      : `Cancellation ${cancellationWords[cancellation.state] ?? 'requested'}`;
  const caveat = [cancelNote, lastError].filter(
    (line): line is string => line !== undefined,
  );
  const base = {
    dot: look.dot,
    word: look.word,
    ...(caveat.length === 0 ? {} : { caveat: caveat.join('. ') }),
  };
  const closedAt = wireTimestamp(observation.closeTime);
  const duration = wireMilliseconds(observation.executionDuration);
  switch (phase) {
    case 'scheduled':
      return { ...base, value: 'Scheduled, waiting for a handler' };
    case 'backing-off': {
      const next = wireTimestamp(observation.nextAttemptScheduleTime);
      return {
        ...base,
        value:
          next === undefined
            ? `Retrying after attempt ${attemptsMade(info)} failed`
            : next > now
              ? `The next attempt starts at ${clockOrDate(next, now)}`
              : `The next attempt was due at ${clockOrDate(next, now)}`,
      };
    }
    case 'running':
      return { ...base, value: 'The handler is running the operation' };
    case 'blocked': {
      const reason = observation.blockedReason;
      return {
        ...base,
        value:
          typeof reason === 'string' && reason !== ''
            ? `Blocked: ${reason}`
            : 'Blocked, waiting on the server',
      };
    }
    case 'completed':
      return {
        ...base,
        value:
          duration !== undefined
            ? `Completed in ${formatDuration(duration)}`
            : closedAt !== undefined
              ? `Completed at ${clockOrDate(closedAt, now)}`
              : 'Completed',
      };
    case 'failed':
      return {
        ...base,
        value:
          closedAt !== undefined
            ? `Failed at ${clockOrDate(closedAt, now)}`
            : 'Failed',
      };
    case 'timed-out':
      return {
        ...base,
        value:
          duration !== undefined
            ? `Timed out after ${formatDuration(duration)}`
            : 'Timed out',
      };
    case 'canceled':
      return {
        ...base,
        value:
          closedAt !== undefined
            ? `Canceled at ${clockOrDate(closedAt, now)}`
            : 'Canceled',
      };
    case 'terminated':
      return {
        ...base,
        value:
          closedAt !== undefined
            ? `Terminated at ${clockOrDate(closedAt, now)}`
            : 'Terminated',
      };
    default:
      return { ...base, value: 'Temporal did not report a status' };
  }
}

export type HistoryEntry = {
  id: string;
  at: number;
  title: string;
  tone: 'error' | 'info' | 'success' | 'warning';
};

/**
 * The moments Temporal still reports: when the operation was scheduled, the last attempt that
 * failed, and when it closed. Temporal does not record when a handler started it, so no entry
 * claims that. Newest first.
 */
export function historyEntries(
  description: OperationDescription,
): HistoryEntry[] {
  const { info } = description;
  const observation = info.observation;
  const phase = operationPhase(info);
  const entries: HistoryEntry[] = [];
  const scheduled = wireTimestamp(observation.scheduleTime);
  if (scheduled !== undefined)
    entries.push({
      id: 'scheduled',
      at: scheduled,
      title: 'Scheduled',
      tone: 'info',
    });
  const failedAt = wireTimestamp(observation.lastAttemptCompleteTime);
  const message = lastFailureMessage(description);
  if (failedAt !== undefined && message !== undefined)
    entries.push({
      id: 'failed',
      at: failedAt,
      title: `Attempt ${Math.max(1, attemptsMade(info))} failed: ${message}`,
      tone: 'error',
    });
  const closed = wireTimestamp(observation.closeTime);
  if (closed !== undefined && isClosed(phase))
    entries.push({
      id: 'closed',
      at: closed,
      title: phaseLooks[phase].word,
      tone:
        phase === 'completed'
          ? 'success'
          : phase === 'failed'
            ? 'error'
            : phase === 'timed-out'
              ? 'warning'
              : 'info',
    });
  return entries.sort((first, second) => second.at - first.at);
}

export const endpointName = (observation: Record<string, unknown>) =>
  typeof observation.endpoint === 'string' && observation.endpoint !== ''
    ? observation.endpoint
    : undefined;

/** `payments.charge`: the service and the operation it names. */
export function serviceAndOperation(
  observation: Record<string, unknown>,
): string | undefined {
  const service =
    typeof observation.service === 'string' ? observation.service : '';
  const operation =
    typeof observation.operation === 'string' ? observation.operation : '';
  if (service === '' && operation === '') return undefined;
  return service === ''
    ? operation
    : operation === ''
      ? service
      : `${service}.${operation}`;
}

/** The callback addresses the operation reports; empty when it was started directly. */
export function callbackAddresses(
  callbacks: readonly Record<string, unknown>[],
): string[] {
  return callbacks.map((callback) => {
    const nexus = asRecord(asRecord(callback.callback)?.nexus);
    return typeof nexus?.url === 'string' && nexus.url !== ''
      ? nexus.url
      : 'A callback with no address';
  });
}

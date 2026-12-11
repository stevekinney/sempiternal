// What the History page says about each recorded event: the family it belongs to, whether it carries
// an outcome, a short summary, and the run it points at. Pure functions over the events the page has
// read, so the log, the timeline and the drawer agree and a test can state each rule without a page.
// Times are milliseconds from the start of the run.

import type { HistoryEvent } from 'sempiternal-web';
import { eventLabel } from './explanation.js';
import { leadingMessageOf } from './failure-chain.js';

/** The kinds an event is grouped under. Workflow tasks bracket every piece of work and are quiet. */
export type EventFamily =
  | 'workflow'
  | 'activity'
  | 'timer'
  | 'child'
  | 'message'
  | 'nexus'
  | 'sdk'
  | 'task';

export const familyLabel: Record<EventFamily, string> = {
  workflow: 'Workflow',
  activity: 'Activity',
  timer: 'Timer',
  child: 'Child',
  message: 'Message',
  nexus: 'Nexus',
  sdk: 'SDK',
  task: 'Task',
};

/** The family of an event, from its type. An event the page does not know is the workflow's own. */
export function familyOf(type: string): EventFamily {
  if (type.startsWith('workflow-task-')) return 'task';
  if (type.startsWith('activity-task-')) return 'activity';
  if (type.startsWith('activity-properties-')) return 'activity';
  if (type.startsWith('timer-')) return 'timer';
  if (type.startsWith('nexus-operation-')) return 'nexus';
  if (
    type.startsWith('child-workflow-execution-') ||
    type.startsWith('start-child-workflow-execution-')
  )
    return 'child';
  if (
    type === 'workflow-execution-signaled' ||
    type.startsWith('workflow-execution-update-') ||
    type.startsWith('signal-external-') ||
    type === 'external-workflow-execution-signaled'
  )
    return 'message';
  if (
    type === 'marker-recorded' ||
    type === 'upsert-workflow-search-attributes' ||
    type.startsWith('workflow-properties-')
  )
    return 'sdk';
  return 'workflow';
}

export type EventOutcome = 'danger' | 'warning' | 'success';

/**
 * The outcome an event carries, which tints its type: a failure or a timeout, a cancellation or a
 * termination, or the workflow completing. Anything else carries none, and colour is only for outcome.
 */
export function outcomeOf(type: string): EventOutcome | undefined {
  if (/(^|-)(failed|timed-out)$/.test(type)) return 'danger';
  if (/(^|-)(canceled|terminated)$/.test(type)) return 'warning';
  if (type === 'workflow-execution-completed') return 'success';
  return undefined;
}

/** A piece of a summary: plain words, or an identifier that is set in monospace. */
export type SummaryPart = { text: string; code?: true };

type Record_ = Record<string, unknown>;
const record = (value: unknown): Record_ | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const nameOf = (value: unknown): string | undefined =>
  text(record(value)?.name);
const attributesOf = (event: HistoryEvent): Record_ =>
  record(event.attributes) ?? {};

/** A worker's identity is long and repeats on every task: the row keeps its end, the drawer the whole. */
export function shortenIdentity(identity: string): string {
  return identity.replace(/^(.*?)-[0-9a-f]{20,}([0-9a-f]{4})$/, '$1-…$2');
}

/** How a duration reads in a summary: `50 ms`, `30 s`, `2 min`, from the wire's seconds and nanos. */
function durationText(value: unknown): string | undefined {
  const duration = record(value);
  if (duration === undefined) return undefined;
  const seconds =
    Number(duration.seconds ?? 0) + Number(duration.nanos ?? 0) / 1e9;
  if (!Number.isFinite(seconds)) return undefined;
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 60) return `${Number(seconds.toFixed(1))} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

/**
 * The words that say what an event is about, with each identifier marked so the row sets it in
 * monospace. An event that closes an activity, a timer, a Nexus operation or an update names it from
 * the event that opened it. A failure says its own message, not the wrapper Temporal puts around it.
 */
export function summaryOf(
  event: HistoryEvent,
  byId: ReadonlyMap<string, HistoryEvent>,
): SummaryPart[] {
  const attributes = attributesOf(event);
  const parts: SummaryPart[] = [];
  const code = (value: string | undefined) => {
    if (value !== undefined) parts.push({ text: value, code: true });
  };
  const words = (value: string | undefined) => {
    if (value !== undefined && value !== '') parts.push({ text: value });
  };
  const opener = (key: string) => {
    const id = attributes[key];
    return id === undefined ? undefined : byId.get(String(id));
  };
  const failure = () => leadingMessageOf(attributes.failure);
  const type = event.type;
  switch (type) {
    case 'workflow-execution-started':
      code(nameOf(attributes.workflowType));
      if (nameOf(attributes.taskQueue) !== undefined) {
        words(' on queue ');
        code(nameOf(attributes.taskQueue));
      }
      break;
    case 'workflow-execution-failed':
    case 'activity-task-failed':
    case 'activity-task-timed-out':
    case 'child-workflow-execution-failed':
    case 'nexus-operation-failed':
    case 'nexus-operation-timed-out':
    case 'workflow-task-failed': {
      const scheduled = opener('scheduledEventId');
      const name =
        type === 'child-workflow-execution-failed'
          ? text(record(attributes.workflowExecution)?.workflowId)
          : scheduled === undefined
            ? undefined
            : type.startsWith('nexus-operation-')
              ? text(attributesOf(scheduled).operation)
              : type.startsWith('activity-task-')
                ? nameOf(attributesOf(scheduled).activityType)
                : undefined;
      code(name);
      if (name !== undefined && failure() !== undefined) words(': ');
      words(failure());
      break;
    }
    case 'workflow-execution-terminated':
      words(text(attributes.reason));
      break;
    case 'workflow-execution-continued-as-new':
      words('Continues as a new run');
      break;
    case 'workflow-execution-signaled':
      code(text(attributes.signalName));
      break;
    case 'workflow-task-scheduled':
      break;
    case 'workflow-task-started':
    case 'workflow-task-completed':
      code(
        text(attributes.identity) === undefined
          ? undefined
          : shortenIdentity(String(attributes.identity)),
      );
      break;
    case 'activity-task-scheduled':
      code(nameOf(attributes.activityType) ?? text(attributes.activityId));
      break;
    case 'activity-task-started':
    case 'activity-task-completed':
    case 'activity-task-canceled':
    case 'activity-task-cancel-requested': {
      const scheduled = opener('scheduledEventId');
      code(
        scheduled === undefined
          ? undefined
          : (nameOf(attributesOf(scheduled).activityType) ??
              text(attributesOf(scheduled).activityId)),
      );
      if (typeof attributes.attempt === 'number' && attributes.attempt > 1)
        words(`, attempt ${attributes.attempt}`);
      break;
    }
    case 'timer-started':
      code(text(attributes.timerId));
      if (durationText(attributes.startToFireTimeout) !== undefined)
        words(` for ${durationText(attributes.startToFireTimeout)}`);
      break;
    case 'timer-fired':
    case 'timer-canceled':
      code(text(attributes.timerId));
      break;
    case 'start-child-workflow-execution-initiated':
    case 'start-child-workflow-execution-failed':
      code(text(attributes.workflowId));
      break;
    case 'marker-recorded':
      code(text(attributes.markerName));
      break;
    default: {
      const child = record(attributes.workflowExecution);
      if (type.startsWith('child-workflow-execution-'))
        code(text(child?.workflowId));
      else if (type.startsWith('nexus-operation-'))
        code(
          text(attributes.operation) ??
            text(attributesOf(opener('scheduledEventId') ?? event).operation) ??
            text(attributes.endpoint),
        );
      else if (type.startsWith('workflow-execution-update-')) {
        // An update is named by its handler; a completed one, from the event that accepted it.
        const request =
          record(attributes.acceptedRequest) ??
          record(attributes.rejectedRequest) ??
          record(attributes.request) ??
          record(
            attributesOf(opener('acceptedEventId') ?? event).acceptedRequest,
          );
        const name =
          text(record(request?.input)?.name) ??
          text(attributes.protocolInstanceId) ??
          text(record(attributes.meta)?.updateId) ??
          text(record(request?.meta)?.updateId);
        code(name);
        if (type === 'workflow-execution-update-rejected') {
          if (name !== undefined && failure() !== undefined) words(': ');
          words(failure());
        }
      }
    }
  }
  return parts;
}

/** A summary as one string, for a cell that cuts it and the title that keeps the whole. */
export const summaryText = (parts: readonly SummaryPart[]) =>
  parts.map((part) => part.text).join('');

/** The other run or workflow an event points at, and how it relates to this run. */
export type RelatedRun = {
  /** What the other one is to this run, the term the drawer gives its link. */
  relation:
    | 'Continued as'
    | 'Continued from'
    | 'Parent workflow'
    | 'Child workflow'
    | 'Other workflow';
  workflowId: string;
  runId?: string;
};

/**
 * The run an event leads to. A run that continues as new, retries or recurs names the next run of
 * the same workflow; a child, a parent or another workflow's event names that workflow, with its run
 * when the event records one.
 */
export function relatedRunOf(
  event: HistoryEvent,
  workflowId: string,
): RelatedRun | undefined {
  const attributes = attributesOf(event);
  const next = text(attributes.newExecutionRunId);
  if (next !== undefined)
    return { relation: 'Continued as', workflowId, runId: next };
  if (event.type === 'workflow-execution-started') {
    const previous = text(attributes.continuedExecutionRunId);
    if (previous !== undefined)
      return { relation: 'Continued from', workflowId, runId: previous };
    const parent = record(attributes.parentWorkflowExecution);
    const parentId = text(parent?.workflowId);
    if (parentId !== undefined) {
      const runId = text(parent?.runId);
      return {
        relation: 'Parent workflow',
        workflowId: parentId,
        ...(runId === undefined ? {} : { runId }),
      };
    }
    return undefined;
  }
  if (
    event.type === 'start-child-workflow-execution-initiated' ||
    event.type === 'start-child-workflow-execution-failed'
  ) {
    const id = text(attributes.workflowId);
    return id === undefined
      ? undefined
      : { relation: 'Child workflow', workflowId: id };
  }
  const execution = record(attributes.workflowExecution);
  const otherId = text(execution?.workflowId);
  if (otherId === undefined) return undefined;
  const runId = text(execution?.runId);
  return {
    relation:
      familyOf(event.type) === 'child' ? 'Child workflow' : 'Other workflow',
    workflowId: otherId,
    ...(runId === undefined ? {} : { runId }),
  };
}

/** One row of the log, ready to draw. */
export type HistoryRow = {
  id: string;
  family: EventFamily;
  type: string;
  typeLabel: string;
  outcome: EventOutcome | undefined;
  /** Milliseconds from the start of the run. */
  at: number;
  summary: SummaryPart[];
};

export function rowOf(
  event: HistoryEvent,
  zero: number,
  millisecondsOf: (event: HistoryEvent) => number | undefined,
  byId: ReadonlyMap<string, HistoryEvent>,
): HistoryRow {
  return {
    id: event.eventId,
    family: familyOf(event.type),
    type: event.type,
    typeLabel: eventLabel(event.type),
    outcome: outcomeOf(event.type),
    at: (millisecondsOf(event) ?? zero) - zero,
    summary: summaryOf(event, byId),
  };
}

/** The events the timeline draws as ticks: signals and updates, and the markers a workflow records. */
export function isMark(event: HistoryEvent): boolean {
  return (
    event.type === 'workflow-execution-signaled' ||
    event.type === 'marker-recorded' ||
    event.type.startsWith('workflow-execution-update-')
  );
}

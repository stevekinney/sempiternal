import { z } from 'zod';
import {
  historyEventHeaderSchema,
  inspectHistoryEvent,
  isHistoryClose,
} from './history-events.js';
import type { HistoryEvent } from './history-events.js';
import { incidentCaptureOperation } from './incident.js';
import type { IncidentArtifact } from './incident.js';
import { defineOperation } from './operation.js';
import { TemporalOperationError } from './protocol.js';
import { referenceKey, workflowExecutionSchema } from './references.js';
import type { WorkflowExecution } from './references.js';
import type { EncodedHistory } from './replay.js';
import type { WireValue } from './wire.js';

const input = z.strictObject({
  left: incidentCaptureOperation.output,
  right: incidentCaptureOperation.output,
});
const eventReference = historyEventHeaderSchema.omit({ eventTime: true });
const comparison = z.strictObject({
  mode: z.enum(['timeline', 'encoded']),
  left: workflowExecutionSchema,
  right: workflowExecutionSchema,
});
const report = z.discriminatedUnion('status', [
  comparison.extend({ status: z.literal('match') }),
  comparison.extend({
    status: z.literal('unavailable'),
    missingHistory: z
      .array(z.enum(['left', 'right']))
      .min(1)
      .max(2),
  }),
  comparison.extend({
    status: z.literal('different'),
    firstDivergence: z.discriminatedUnion('reason', [
      z.strictObject({
        reason: z.literal('event-type'),
        left: eventReference,
        right: eventReference,
      }),
      z.strictObject({
        reason: z.literal('event-details'),
        left: eventReference,
        right: eventReference,
        changedFields: z.array(z.string()).min(1),
      }),
      z.strictObject({
        reason: z.literal('unmatched-event'),
        left: eventReference.nullable(),
        right: eventReference.nullable(),
      }),
    ]),
  }),
]);

/** Compare two supplied incident captures without contacting Temporal. */
export const historyCompareOperation = defineOperation({
  id: 'history.compare',
  family: 'history',
  behavior: 'read',
  input,
  output: report,
  reference: (_, { connectionId }) => ({ kind: 'connection', connectionId }),
});

/** The first observed difference, or the reason a comparison could not run. */
export type HistoryComparison = z.output<typeof report>;
type EventHeader = z.output<typeof historyEventHeaderSchema>;

function invalidHistory(message: string): never {
  throw new TemporalOperationError({
    operationId: historyCompareOperation.descriptor.id,
    code: 'INVALID_INPUT',
    message,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });
}

function checkSequence(
  events: EventHeader[],
  execution: WorkflowExecution,
  incident: IncidentArtifact,
) {
  if (referenceKey(execution) !== referenceKey(incident.execution))
    invalidHistory(
      'A History attachment does not match its incident execution.',
    );
  if (
    events.length === 0 ||
    events.length > 25_000 ||
    events.some(({ eventId }, index) => eventId !== String(index + 1))
  )
    invalidHistory(
      'History must contain between 1 and 25,000 consecutive events starting at Event ID 1.',
    );
}

function timeline(incident: IncidentArtifact) {
  if (incident.history.state === 'unavailable') return;
  const { timeline, execution } = incident.history.data;
  checkSequence(timeline, execution, incident);
  return timeline;
}

function encodedEvents(history: EncodedHistory, incident: IncidentArtifact) {
  if (history.history.events.length > 25_000)
    invalidHistory('Encoded History exceeds 25,000 events.');
  let events: HistoryEvent[];
  try {
    events = history.history.events.map(inspectHistoryEvent);
  } catch {
    return invalidHistory('Encoded History contains an invalid event.');
  }
  checkSequence(events, history.execution, incident);
  if (!isHistoryClose(events.at(-1)))
    invalidHistory('Encoded History must end with a terminal event.');
  return events;
}

function equal(
  left: WireValue | undefined,
  right: WireValue | undefined,
): boolean {
  if (left === right) return true;
  if (Array.isArray(left))
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => equal(value, right[index]))
    );
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    !Array.isArray(right)
  ) {
    const keys = Object.keys(left);
    return (
      keys.length === Object.keys(right).length &&
      keys.every(
        (key) => Object.hasOwn(right, key) && equal(left[key], right[key]),
      )
    );
  }
  return false;
}

const incidentalFields = new Set([
  'identity',
  'requestId',
  'historySizeBytes',
  'workflowExecutionExpirationTime',
]);

function differentiatingFields(
  left: HistoryEvent,
  right: HistoryEvent,
  leftRun: WorkflowExecution,
  rightRun: WorkflowExecution,
) {
  const leftFields: Record<string, WireValue | undefined> =
    left.attributes ?? {};
  const rightFields: Record<string, WireValue | undefined> =
    right.attributes ?? {};
  return [...new Set([...Object.keys(leftFields), ...Object.keys(rightFields)])]
    .filter((field) => {
      if (incidentalFields.has(field)) return false;
      if (left.type === 'workflow-execution-started') {
        if (
          field === 'workflowId' &&
          leftFields[field] === leftRun.workflowId &&
          rightFields[field] === rightRun.workflowId
        )
          return false;
        if (
          ['firstExecutionRunId', 'originalExecutionRunId'].includes(field) &&
          leftFields[field] === leftRun.runId &&
          rightFields[field] === rightRun.runId
        )
          return false;
      }
      return !equal(leftFields[field], rightFields[field]);
    })
    .sort();
}

const reference = ({ eventId, eventType }: EventHeader) => ({
  eventId,
  ...(eventType === undefined ? {} : { eventType }),
});

/** Compare incident Histories in recorded order and return the first divergence without payload values. */
export function compareIncidentHistories({
  left,
  right,
}: z.output<typeof input>): HistoryComparison {
  const leftTimeline = timeline(left);
  const rightTimeline = timeline(right);
  const leftReplay = left.replayHistory;
  const rightReplay = right.replayHistory;
  const replayAvailable =
    leftReplay?.state === 'captured' && rightReplay?.state === 'captured';
  const leftEncoded = replayAvailable
    ? encodedEvents(leftReplay.data, left)
    : undefined;
  const rightEncoded = replayAvailable
    ? encodedEvents(rightReplay.data, right)
    : undefined;
  const base = {
    mode: replayAvailable ? ('encoded' as const) : ('timeline' as const),
    left: left.execution,
    right: right.execution,
  };
  const leftEvents = leftEncoded ?? leftTimeline;
  const rightEvents = rightEncoded ?? rightTimeline;
  if (!leftEvents || !rightEvents)
    return {
      ...base,
      status: 'unavailable',
      missingHistory: [
        ...(!leftEvents ? ['left' as const] : []),
        ...(!rightEvents ? ['right' as const] : []),
      ],
    };

  for (
    let index = 0;
    index < Math.max(leftEvents.length, rightEvents.length);
    index++
  ) {
    const leftEvent = leftEvents[index];
    const rightEvent = rightEvents[index];
    if (!leftEvent || !rightEvent)
      return {
        ...base,
        status: 'different',
        firstDivergence: {
          reason: 'unmatched-event',
          left: leftEvent ? reference(leftEvent) : null,
          right: rightEvent ? reference(rightEvent) : null,
        },
      };

    const eventReferences = {
      left: reference(leftEvent),
      right: reference(rightEvent),
    };
    if (leftEvent.eventType !== rightEvent.eventType)
      return {
        ...base,
        status: 'different',
        firstDivergence: { reason: 'event-type', ...eventReferences },
      };
    const leftDetails = leftEncoded?.[index];
    const rightDetails = rightEncoded?.[index];
    if (leftDetails && rightDetails) {
      const changedFields = differentiatingFields(
        leftDetails,
        rightDetails,
        left.execution,
        right.execution,
      );
      if (changedFields.length)
        return {
          ...base,
          status: 'different',
          firstDivergence: {
            reason: 'event-details',
            ...eventReferences,
            changedFields,
          },
        };
    }
  }
  return { ...base, status: 'match' };
}

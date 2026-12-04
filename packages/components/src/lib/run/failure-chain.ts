// What the Failure tab says about a run that closed with a failure. `workflow.result` carries the
// failure as a chain: the layer the workflow saw outermost, then each cause inside it, down to the
// root cause that actually raised. This turns that chain, and the events the History recorded for
// it, into the layers the page draws: the root cause first, then the layers that wrapped it, each
// with the events that record it. Pure functions, so a unit test states each rule without a page.

import type { HistoryEvent, TemporalFailure } from 'temporal-web';
import { eventLabel } from './explanation.js';

/** The kinds of failure the page names. `info.type` of a layer decides it. */
export const layerLabels: Record<string, string> = {
  application: 'Application error',
  activity: 'Activity failed',
  'child-workflow-execution': 'Child workflow failed',
  timeout: 'Timeout',
  canceled: 'Canceled',
  terminated: 'Terminated',
  server: 'Server error',
  'nexus-operation-execution': 'Nexus operation failed',
  'nexus-handler': 'Nexus handler failed',
  'reset-workflow': 'Reset',
  unspecified: 'Failure',
};

export type LayerKind =
  | 'application'
  | 'activity'
  | 'child'
  | 'timeout'
  | 'canceled'
  | 'terminated'
  | 'other';

const kindOfInfo = (type: string): LayerKind =>
  type === 'application' ||
  type === 'activity' ||
  type === 'timeout' ||
  type === 'canceled' ||
  type === 'terminated'
    ? type
    : type === 'child-workflow-execution'
      ? 'child'
      : 'other';

/** Temporal's own wrapper messages say nothing the layer's kind does not, so they are not repeated. */
const generic =
  /^(Activity task failed|Child Workflow execution failed|Workflow execution failed|nexus operation completed unsuccessfully)$/i;

/** An event that records a layer, and what it says about that layer. */
export type LayerEvent = { eventId: string; type: string; note: string };

/** Where a layer happened: this run, or the child run a child layer points at. */
export type LayerScope =
  | { kind: 'this' }
  | {
      kind: 'child';
      workflowId: string;
      runId: string | undefined;
      /** Whether the child's History was read. */
      readable: boolean;
    };

export type FailureLayer = {
  id: string;
  kind: LayerKind;
  /** The kind in words, as the chain labels it. */
  label: string;
  /** The type the failure names (`PaymentDeclined`, an activity type, a workflow type), if it names one. */
  type: string | undefined;
  /** The layer's own message, left out when it only repeats what the kind says. */
  message: string | undefined;
  nonRetryable: boolean;
  /** The activity's retry state as the server recorded it, for the layer that names one. */
  retryState: number | undefined;
  stack: string | undefined;
  stackLines: number;
  scope: LayerScope;
  events: LayerEvent[];
};

export type FailureChain =
  | {
      state: 'recorded';
      root: FailureLayer;
      /** The layers around the root cause, innermost first, so the page reads from cause to symptom. */
      wrappers: FailureLayer[];
      /** The child runs the chain passed through, which the page may read to cite their events. */
      children: { workflowId: string; runId: string | undefined }[];
    }
  | {
      state: 'not-recorded';
      root: FailureLayer;
      wrappers: [];
      children: [];
    };

type Record_ = Record<string, unknown>;
const record = (value: unknown): Record_ | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
/** Wrapper texts the SDK writes for other outcomes. Only the single leading message skips these; the
 *  Failure tab keeps them, because there each one is the only word for how that layer ended. */
const otherWrapper =
  /^(Activity task timed out|Activity cancelled|Child Workflow execution (timed out|cancelled|terminated))$/i;
const wraps = (message: string) =>
  generic.test(message) || otherWrapper.test(message);
const attributesOf = (event: HistoryEvent): Record_ =>
  record(event.attributes) ?? {};

/**
 * The one message that stands for a failure where there is room for only one, as in the closed run's
 * callout and a History row: the outermost one that is not a wrapper's, so what the application said
 * of its own failure is kept, and the innermost one when every message is a wrapper's. It takes the
 * failure as `workflow.result` returns it or as a History event records it.
 */
export function leadingMessageOf(failure: unknown): string | undefined {
  let innermost: string | undefined;
  for (
    let layer = record(failure);
    layer !== undefined;
    layer = record(layer.cause)
  ) {
    const message = text(layer.message);
    if (message === undefined) continue;
    if (!wraps(message)) return message;
    innermost = message;
  }
  return innermost;
}

const infoAttributes = (failure: TemporalFailure): Record_ =>
  'attributes' in failure.info ? (record(failure.info.attributes) ?? {}) : {};

/** The layers of a failure, outermost first, following each `cause`. */
function walk(failure: TemporalFailure | undefined): TemporalFailure[] {
  const layers: TemporalFailure[] = [];
  for (let current = failure; current; current = current.cause)
    layers.push(current);
  return layers;
}

const nameOf = (value: unknown): string | undefined =>
  text(record(value)?.name);

/** How many lines a stack trace has. */
export const stackLinesOf = (stack: string | undefined) =>
  stack === undefined || stack === '' ? 0 : stack.split('\n').length;

/**
 * The events a History holds for one scope, found by the ids the layers name. A layer that names
 * an event the History does not hold (a page that was not read, a child that was not readable)
 * simply cites nothing.
 */
export type ScopeEvents = readonly HistoryEvent[] | undefined;

function closingOf(events: ScopeEvents): HistoryEvent | undefined {
  return events?.findLast(
    (event) => event.type === 'workflow-execution-failed',
  );
}

function eventNamed(
  events: ScopeEvents,
  eventId: unknown,
): HistoryEvent | undefined {
  const id = eventId === undefined ? undefined : String(eventId);
  return id === undefined
    ? undefined
    : events?.find((event) => event.eventId === id);
}

const cite = (event: HistoryEvent | undefined, note: string): LayerEvent[] =>
  event === undefined
    ? []
    : [{ eventId: event.eventId, type: eventLabel(event.type), note }];

/**
 * Turns the failure `workflow.result` returned, with the events read for this run and for each
 * child it passed through, into the layers the page draws. A result with no failure body (the
 * server does not record one for some closes) is built from the closing event's type alone.
 */
export function chainOf(options: {
  failure: TemporalFailure | undefined;
  /** This run's events. */
  events: ScopeEvents;
  /** A child's events by its workflow ID, or `unreadable` when the History was refused. */
  childEvents?: ReadonlyMap<string, ScopeEvents | 'unreadable'>;
}): FailureChain {
  const { failure, events } = options;
  if (failure === undefined) {
    const closing = closingOf(events);
    return {
      state: 'not-recorded',
      root: {
        id: 'layer-0',
        kind: 'other',
        label: 'Workflow failed',
        type: undefined,
        message: undefined,
        nonRetryable: false,
        retryState: undefined,
        stack: undefined,
        stackLines: 0,
        scope: { kind: 'this' },
        events: cite(closing, 'The event that closed the run'),
      },
      wrappers: [],
      children: [],
    };
  }
  const layers = walk(failure);
  // Each layer happens in a scope: the run, until a child layer, and then the child it names.
  type Pending = { layer: TemporalFailure; scope: LayerScope; index: number };
  const pending: Pending[] = [];
  const children: { workflowId: string; runId: string | undefined }[] = [];
  let scope: LayerScope = { kind: 'this' };
  layers.forEach((layer, index) => {
    pending.push({ layer, scope, index });
    if (layer.info.type === 'child-workflow-execution') {
      const execution = record(infoAttributes(layer).workflowExecution);
      const workflowId = text(execution?.workflowId);
      if (workflowId !== undefined) {
        const runId = text(execution?.runId);
        children.push({ workflowId, runId });
        const read = options.childEvents?.get(workflowId);
        scope = {
          kind: 'child',
          workflowId,
          runId,
          readable: read !== undefined && read !== 'unreadable',
        };
      }
    }
  });
  const eventsOf = (where: LayerScope): ScopeEvents => {
    if (where.kind === 'this') return events;
    const read = options.childEvents?.get(where.workflowId);
    return read === 'unreadable' ? undefined : read;
  };

  const built = pending.map(({ layer, scope: where, index }): FailureLayer => {
    const info = infoAttributes(layer);
    const scoped = eventsOf(where);
    const kind = kindOfInfo(layer.info.type);
    // The layer outside this one, in the same scope, decides what a layer cites.
    const outer = pending[index - 1];
    const outerSameScope =
      outer !== undefined &&
      JSON.stringify(outer.scope) === JSON.stringify(where)
        ? outer.layer
        : undefined;
    const outermostHere = outerSameScope === undefined;
    let cited: LayerEvent[] = [];
    if (kind === 'child') {
      cited = [
        ...cite(
          scoped?.find(
            (event) =>
              event.type === 'child-workflow-execution-failed' &&
              (info.initiatedEventId === undefined ||
                String(attributesOf(event).initiatedEventId) ===
                  String(info.initiatedEventId)),
          ),
          'The child failed',
        ),
        ...(outermostHere ? cite(closingOf(scoped), 'This run failed') : []),
      ];
    } else if (kind === 'activity') {
      const scheduledId =
        info.scheduledEventId === undefined
          ? undefined
          : String(info.scheduledEventId);
      const ended = scoped?.find(
        (event) =>
          (event.type === 'activity-task-failed' ||
            event.type === 'activity-task-timed-out') &&
          scheduledId !== undefined &&
          String(attributesOf(event).scheduledEventId) === scheduledId,
      );
      cited = [
        ...cite(ended, 'The activity failed'),
        ...(outermostHere
          ? cite(closingOf(scoped), 'The workflow failed')
          : []),
      ];
    } else if (
      kind === 'application' &&
      outerSameScope?.info.type === 'activity'
    ) {
      const started = eventNamed(
        scoped,
        infoAttributes(outerSameScope).startedEventId,
      );
      cited = cite(started, 'The attempt that raised it');
    } else if (outermostHere) {
      cited = cite(closingOf(scoped), 'The workflow failed');
    }
    const message = text(layer.message);
    const type =
      kind === 'application'
        ? text(info.type)
        : kind === 'activity'
          ? nameOf(info.activityType)
          : kind === 'child'
            ? nameOf(info.workflowType)
            : undefined;
    return {
      id: `layer-${index}`,
      kind,
      label: layerLabels[layer.info.type] ?? 'Failure',
      type,
      message:
        message === undefined || generic.test(message) ? undefined : message,
      nonRetryable: info.nonRetryable === true,
      retryState:
        typeof info.retryState === 'number' ? info.retryState : undefined,
      stack: text(layer.stackTrace),
      stackLines: stackLinesOf(text(layer.stackTrace)),
      scope: where,
      events: cited,
    };
  });
  const rootIndex = built.length - 1;
  const root = built[rootIndex] as FailureLayer;
  // The root cause always has its message as the headline, even a wrapper-sounding one.
  const rootLayer = layers[rootIndex] as TemporalFailure;
  const rootMessage = text(rootLayer.message);
  return {
    state: 'recorded',
    root: { ...root, message: rootMessage },
    wrappers: built.slice(0, rootIndex).reverse(),
    children,
  };
}

/** The retry sentence under the root cause: retryable or not, and why it failed when it did. */
export function retryabilityOf(
  root: FailureLayer,
  wrappers: readonly FailureLayer[],
): 'non-retryable' | 'exhausted' | 'retryable' | undefined {
  if (root.kind !== 'application') return undefined;
  if (root.nonRetryable) return 'non-retryable';
  const activity = wrappers.find((layer) => layer.kind === 'activity');
  // 4 is `maximum-attempts-reached` in the server's retry states.
  return activity?.retryState === 4 ? 'exhausted' : 'retryable';
}

/** The activity a failure was raised in, from the nearest activity layer. */
export const activityOf = (
  root: FailureLayer,
  wrappers: readonly FailureLayer[],
): string | undefined =>
  [root, ...wrappers].find((layer) => layer.kind === 'activity')?.type;

/** Whether the failure was raised in a Nexus handler: a Nexus layer wraps it, with no activity between. */
export const raisedInNexusHandler = (
  wrappers: readonly FailureLayer[],
): boolean =>
  wrappers.some(
    (layer) =>
      layer.label === layerLabels['nexus-handler'] ||
      layer.label === layerLabels['nexus-operation-execution'],
  );

/**
 * The common shape of a failure, which the page draws (held, with a placeholder over it) while the
 * real one is read: a root cause raised in an activity, one event that records it, a stack, and one
 * layer around it with its two events. The placeholder takes its size from the same markup the
 * loaded page uses, so it holds the loaded height at every width. A failure of another depth
 * grows or shrinks at the end of the page, never above it.
 */
export const placeholderChain: FailureChain = {
  state: 'recorded',
  root: {
    id: 'layer-1',
    kind: 'application',
    label: 'Application error',
    type: 'Failure',
    message: 'Message',
    nonRetryable: false,
    retryState: undefined,
    stack: 'at a\nat b\nat c',
    stackLines: 3,
    scope: { kind: 'this' },
    events: [
      {
        eventId: '11',
        type: 'Activity task started',
        note: 'The attempt that raised it',
      },
    ],
  },
  wrappers: [
    {
      id: 'layer-0',
      kind: 'activity',
      label: 'Activity failed',
      type: 'Activity',
      message: undefined,
      nonRetryable: false,
      retryState: 4,
      stack: undefined,
      stackLines: 0,
      scope: { kind: 'this' },
      events: [
        {
          eventId: '12',
          type: 'Activity task failed',
          note: 'The activity failed',
        },
        {
          eventId: '13',
          type: 'Workflow execution failed',
          note: 'The workflow failed',
        },
      ],
    },
  ],
  children: [],
};

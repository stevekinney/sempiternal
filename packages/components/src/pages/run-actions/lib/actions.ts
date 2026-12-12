// What the Actions tab offers on a run, and the words it says about each. The list is the same for
// every run; which rows are available follows the run's state, and which are held back follows what
// `connection.capabilities` reports for each action's exact call.
import type { WorkflowExecution } from 'sempiternal-web';
import {
  capabilityCopy,
  type CapabilityKind,
} from '../../../lib/capability.js';
import {
  cancelWorkflow,
  changeVersion,
  deleteWorkflow,
  exportHistory,
  pauseWorkflow,
  resetWorkflow,
  resumeWorkflow,
  terminateWorkflow,
} from '../operations.js';

export type ActionId =
  'reset' | 'version' | 'cancel' | 'terminate' | 'delete' | 'pause' | 'export';

export const actionIds: readonly ActionId[] = [
  'reset',
  'version',
  'cancel',
  'terminate',
  'delete',
  'pause',
  'export',
];

export const isActionId = (value: string | null): value is ActionId =>
  value !== null && (actionIds as readonly string[]).includes(value);

/** Cancel, terminate and pause say where they came from, because no control on this page draws a reason. */
export const requestReason = 'Requested from the Temporal UI';

/** The actions that apply from a reviewed plan, so a plan-only host holds nothing back. */
export const reviewedActions: ReadonlySet<ActionId> = new Set([
  'reset',
  'cancel',
  'terminate',
  'delete',
]);

export type ActionRow = {
  id: ActionId;
  title: string;
  description: string;
  /** Whether this run's state allows the action at all. */
  available: boolean;
};

/** The rows of the list. One row is Pause while the run runs and Resume once it is paused. */
export function rowsOf(state: {
  closed: boolean;
  paused: boolean;
}): ActionRow[] {
  const { closed, paused } = state;
  return [
    {
      id: 'reset',
      title: 'Reset to an earlier point',
      description: 'Start a new run from a completed workflow task',
      available: true,
    },
    {
      id: 'version',
      title: 'Change the worker version',
      description: 'Choose which build runs the next workflow task',
      available: !closed,
    },
    {
      id: 'cancel',
      title: 'Request cancellation',
      description: 'Ask the workflow to stop; its code decides how',
      available: !closed,
    },
    {
      id: 'terminate',
      title: 'Terminate',
      description: 'Stop it now; the code gets no say',
      available: !closed,
    },
    {
      id: 'delete',
      title: 'Delete this run',
      description: 'Remove a closed run and its history',
      available: closed,
    },
    paused
      ? {
          id: 'pause',
          title: 'Resume',
          description: 'Let its workflow tasks run again',
          available: !closed,
        }
      : {
          id: 'pause',
          title: 'Pause',
          description: 'Hold its workflow tasks until resumed',
          available: !closed,
        },
    {
      id: 'export',
      title: 'Export',
      description: 'Download the history for replay or a redacted timeline',
      available: true,
    },
  ];
}

/** The heading over the rows this run's state rules out, so the reason is said once. */
export const unavailableHeading = (closed: boolean) =>
  closed ? 'For open runs only' : 'For closed runs only';

/** The operation an action's row stands for. The Pause row is Resume once the run is paused. */
export function operationOf(id: ActionId, paused: boolean): string | undefined {
  switch (id) {
    case 'reset':
      return resetWorkflow.descriptor.id;
    case 'version':
      return changeVersion.descriptor.id;
    case 'cancel':
      return cancelWorkflow.descriptor.id;
    case 'terminate':
      return terminateWorkflow.descriptor.id;
    case 'delete':
      return deleteWorkflow.descriptor.id;
    case 'pause':
      return paused
        ? resumeWorkflow.descriptor.id
        : pauseWorkflow.descriptor.id;
    case 'export':
      return undefined;
  }
}

/**
 * The calls the host is asked about, each with an input that parses and never changes while the
 * page is open, so choosing a reset point or an override does not read again and re-gate a control.
 * Pause and Resume are asked together, because each is its own call with its own report.
 */
export function proposedCalls(execution: WorkflowExecution) {
  const requestId = 'capability-check';
  return [
    {
      operation: resetWorkflow.descriptor.id,
      input: {
        execution,
        requestId,
        reason: requestReason,
        workflowTaskFinishEventId: '1',
      },
    },
    {
      operation: changeVersion.descriptor.id,
      input: { execution, override: { type: 'auto-upgrade' } },
    },
    {
      operation: cancelWorkflow.descriptor.id,
      input: { execution, requestId, reason: requestReason },
    },
    {
      operation: terminateWorkflow.descriptor.id,
      input: { execution, reason: requestReason },
    },
    { operation: deleteWorkflow.descriptor.id, input: { execution } },
    {
      operation: pauseWorkflow.descriptor.id,
      input: { execution, requestId, reason: requestReason },
    },
    {
      operation: resumeWorkflow.descriptor.id,
      input: { execution, requestId, reason: requestReason },
    },
    // Replay export works only where the host supplies replay metadata.
    {
      operation: exportHistory.descriptor.id,
      input: { execution, source: 'history' },
    },
  ];
}

/** What a row says in place of its description when the connection holds the action back. */
export const heldNote: Partial<Record<CapabilityKind, string>> = {
  disabled: 'Turned off on this connection',
  unsupported: 'Not supported on this connection',
  'not-installed': 'Not installed on this host',
  'host-configuration': 'The host has not set this up',
  unauthenticated: 'Sign in to use it',
  forbidden: 'You are not allowed',
  'invalid-input': 'Cannot be checked',
  'runtime-forbidden': 'Refused for this caller',
  'plan-required': 'Only from a reviewed plan',
};

/**
 * Whether a report holds the action back. A plan-only host holds back a direct command, and
 * leaves a reviewed one alone, because every apply of it already starts from a plan.
 */
export function heldBy(
  kind: CapabilityKind | undefined,
  id: ActionId,
): CapabilityKind | null {
  if (kind === undefined || !capabilityCopy[kind].blocks) return null;
  if (kind === 'plan-required' && reviewedActions.has(id)) return null;
  return kind;
}

export const heldLine = (kind: CapabilityKind) =>
  heldNote[kind] ?? capabilityCopy[kind].label;

import type { ProposedCall } from '../../resources/capability-resource.svelte.js';
import type { DoctorCheck, DoctorOutput } from 'temporal-web';

export const doctorChecks = [
  { key: 'connectivity', label: 'Connectivity' },
  { key: 'tls', label: 'TLS' },
  { key: 'auth', label: 'Authentication' },
  { key: 'namespace', label: 'Namespace' },
  { key: 'codec', label: 'Codec' },
] as const;

export type DoctorCheckKey = (typeof doctorChecks)[number]['key'];

/** The first check that failed. Checks that depend on it are skipped, never failed. */
export function failingCheck(
  report: DoctorOutput,
): (typeof doctorChecks)[number] | undefined {
  return doctorChecks.find(
    (check) => report.checks[check.key].status === 'fail',
  );
}

export function checkOf(
  report: DoctorOutput,
  key: DoctorCheckKey,
): DoctorCheck {
  return report.checks[key];
}

export type ProposedAction = ProposedCall & {
  /** What the action is, in the words the table uses. */
  label: string;
  /** The page that would send it. */
  pageLabel: string;
};

const exampleRunId = '00000000-0000-4000-8000-000000000000';

/**
 * The calls this page asks the host about, in one `connection.capabilities` request. Twenty is the
 * most a request may carry. Each carries the shape of input its page would send, with placeholder
 * identifiers: the check inspects installation, access, and runtime evidence, and sends nothing.
 * Commands the app does not build (such as registering a namespace) are not proposed.
 */
export function proposedActions(
  connectionId: string,
  namespace: string,
): ProposedAction[] {
  const execution = {
    kind: 'workflow-execution',
    connectionId,
    namespace,
    workflowId: 'proposed-workflow',
    runId: exampleRunId,
  };
  const request = { requestId: 'proposed-request', reason: 'Capability check' };
  return [
    {
      label: 'Reset a run',
      pageLabel: 'Actions',
      operation: 'workflow.reset',
      input: { execution, ...request, workflowTaskFinishEventId: '3' },
    },
    {
      label: 'Pause a run',
      pageLabel: 'Actions',
      operation: 'workflow.pause',
      input: { execution, ...request },
    },
    {
      label: 'Change a run’s worker version',
      pageLabel: 'Actions',
      operation: 'workflow.change-version',
      input: { execution, override: { type: 'auto-upgrade' } },
    },
    {
      label: 'Terminate a run',
      pageLabel: 'Actions',
      operation: 'workflow.terminate',
      input: { execution, reason: request.reason },
    },
    {
      label: 'Start a batch',
      pageLabel: 'Batches',
      operation: 'batch.start',
      input: {
        namespace,
        jobId: 'proposed-batch',
        reason: request.reason,
        target: { type: 'query', query: 'WorkflowType = "proposed"' },
        action: 'cancel',
        maxOperationsPerSecond: 1,
      },
    },
    {
      label: 'Stop a batch',
      pageLabel: 'Batches',
      operation: 'batch.stop',
      input: { namespace, jobId: 'proposed-batch', reason: request.reason },
    },
    {
      label: 'Trigger or pause a schedule',
      pageLabel: 'Schedules',
      operation: 'schedule.patch',
      input: {
        namespace,
        scheduleId: 'proposed-schedule',
        requestId: request.requestId,
        change: { type: 'pause', note: request.reason },
      },
    },
    {
      label: 'Delete a schedule',
      pageLabel: 'Schedules',
      operation: 'schedule.delete',
      input: { namespace, scheduleId: 'proposed-schedule' },
    },
    {
      label: 'Delete a namespace',
      pageLabel: 'Namespaces',
      operation: 'namespace.delete',
      input: { namespace },
    },
    {
      label: 'Remove a Search Attribute',
      pageLabel: 'Settings',
      operation: 'namespace.remove-search-attributes',
      input: { namespace, attributes: ['ProposedAttribute'] },
    },
    {
      label: 'Delete a workflow rule',
      pageLabel: 'Settings',
      operation: 'workflow-rule.delete',
      input: { namespace, ruleId: 'proposed-rule' },
    },
    {
      label: 'Set a deployment’s ramp',
      pageLabel: 'Deployments',
      operation: 'deployment.set-ramping',
      input: {
        namespace,
        deployment: 'proposed-deployment',
        target: { type: 'version', buildId: 'proposed-build' },
        conflictToken: 'AA==',
        percentage: 10,
      },
    },
    {
      label: 'Delete a deployment',
      pageLabel: 'Deployments',
      operation: 'deployment.delete',
      input: { namespace, deployment: 'proposed-deployment' },
    },
    {
      label: 'Export saved views',
      pageLabel: 'Executions',
      operation: 'view.export',
      input: { namespace, project: 'proposed-project' },
    },
    {
      label: 'Inspect a write receipt',
      pageLabel: 'Command journal',
      operation: 'receipt.inspect-write',
      input: {
        receipt: {
          operation: 'batch.stop',
          namespace,
          jobId: 'proposed-batch',
        },
      },
    },
  ];
}

/** The feature Temporal advertises for a family, which is context and never an authorization. */
export function advertisedFeature(operation: string): string {
  return operation.split('.')[0] === 'schedule'
    ? 'Schedules'
    : 'Build ID versioning';
}

/** The status word for a namespace state the host reported. */
export function namespaceStateWord(state: string): string {
  switch (state) {
    case 'registered':
      return 'Registered';
    case 'deprecated':
      return 'Deprecated';
    case 'deleted':
      return 'Deleting';
    default:
      return 'Unknown';
  }
}

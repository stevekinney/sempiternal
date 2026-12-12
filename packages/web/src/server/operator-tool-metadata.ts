import type { OperationDescriptor } from '../operation.js';

const operationPurposes: Record<string, string> = {
  'approval.decide':
    'Record one approve or reject decision for an exact approval revision and action digest. The host stamps the authenticated reviewer; retrying the same command returns its receipt.',
  'approval.inspect':
    'Read an approval request, its status and decision, and the audit trail recorded in History.',
  'batch.start':
    'Submit a bulk job for exact Runs or a Visibility query. Observe progress with batch.describe.',
  'batch.stop':
    'Stop processing the remaining targets of a batch job. Completed actions remain in effect.',
  'connection.doctor':
    'Check Temporal connectivity, TLS, authentication, namespace access, and the configured Codec Server.',
  'connection.capabilities':
    'Check installation, caller authorization, and runtime capability evidence for exact proposed calls without dispatching them.',
  'connection.status':
    'Sample connection health and selected Workflow Runs and Task Queues within one namespace.',
  'task-queue.diagnose':
    'Read bounded Task Queue samples, explain observed findings, and suggest read-only follow-up checks.',
  'task-queue.telemetry':
    'Read optional host-provided Task Queue telemetry for a bounded time window. No telemetry is collected by default.',
  'worker-fleet.prepare':
    'Prepare a signed Worker Fleet change plan from a trusted host adapter without applying it.',
  'worker-fleet.apply':
    'Apply a previously prepared Worker Fleet plan after digest confirmation.',
  'history.compare':
    'Compare two incident captures and report the first divergent History event.',
  'history.corpus.capture':
    'Freeze the encoded Histories for exact Workflow Runs for reproducible replay.',
  'incident.capture':
    'Collect status, redacted History, Task Queue, and Worker evidence for an exact Run.',
  'plan.apply':
    'Recheck a reviewed plan and submit its destructive or bulk action.',
  'plan.prepare':
    'Collect current evidence and prepare a reviewable destructive or bulk action.',
  'receipt.get':
    'Read a persisted Workflow start receipt in the current scope.',
  'receipt.list':
    'List persisted Workflow start receipts in the current scope.',
  'receipt.reconcile':
    'Read Temporal evidence for an operation receipt without resubmitting the original write.',
  'workflow.describe':
    'Describe an exact Workflow Run or the latest Run in a Workflow chain.',
  'workflow.result':
    'Wait for an exact Workflow Run to close and return its typed outcome and Event ID. Optionally follow recorded successor Runs.',
  'workflow.metadata':
    'Query the SDK Worker for registered Workflow message metadata on an exact Run.',
  'workflow.stack-trace':
    'Query the SDK Worker for a standard or enhanced stack trace on an exact Run.',
  'workflow.trace':
    'Read bounded parent, child, and successor edges from authorized Workflow Histories.',
  'reconciliation.prepare':
    'Read an existing Temporal resource and produce an expiring declarative diff.',
  'reconciliation.apply':
    'Apply a reviewed declarative diff after rechecking live state.',
  'workflow.explain':
    'Explain the recorded state of an exact Workflow Run with Event IDs.',
  'workflow.start':
    'Start a Workflow and return the Run ID and request receipt.',
  'workflow.terminate': 'Terminate an exact Workflow Run.',
  'workflow.update':
    'Send a Workflow Update and wait for its requested lifecycle stage.',
};

/** The agent tool description for an operation, including when it needs a running worker. */
export function operatorToolDescription(descriptor: OperationDescriptor) {
  const base =
    operationPurposes[descriptor.id] ??
    `Temporal ${descriptor.id} (${descriptor.behavior}). Uses the configured operator scope.`;
  return descriptor.requiresWorker
    ? `${base} A worker polling the Workflow's task queue must answer it; with none polling it waits out its deadline and the error reports how many workers were seen polling.`
    : base;
}

/** Convert a shared operation identifier into its agent tool name. */
export function operatorToolName(operationId: string) {
  return `temporal_${operationId.replaceAll(/[.-]/g, '_')}`;
}

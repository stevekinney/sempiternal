// Deep links. The prototype navigates by hash, `#route` or `#route~name_value~name_value`, so any
// view a person can reach, including which run, event, schedule, task queue, or query it shows, is
// also a link they can copy. The artifact host passes a fragment through only when every character
// is a letter, digit, `_`, `-`, `.`, or `~`; anything else and the page receives no fragment at all.
// So `~` separates parameters, `_` separates a name from its value, and a value with any other
// character (a query, a worker identity) is written as `.` and its UTF-8 bytes in base64url.
//
// A link names an entity only when its destination shows that entity: a run with a captured
// history opens that history; a run Visibility knows about but with no captured history opens a
// page that says so; anything else opens a page that names it as an example.
import { executions, runs } from './sample';

export type Parameters = Record<string, string>;

const plain = /^[A-Za-z0-9-][A-Za-z0-9.-]*$/;
const encode = (value: string) =>
  plain.test(value) ? value : '.' + btoa(String.fromCharCode(...new TextEncoder().encode(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (value: string) => {
  if (!value.startsWith('.')) return value;
  const binary = atob(value.slice(1).replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
};

export function parseHash(hash: string): { id: string; parameters: Parameters } {
  const [id = '', ...pairs] = hash.replace(/^#/, '').split('~');
  const parameters: Parameters = {};
  for (const pair of pairs) {
    const at = pair.indexOf('_');
    if (at <= 0) continue;
    try {
      parameters[pair.slice(0, at)] = decode(pair.slice(at + 1));
    } catch {
      // A value that is not valid base64url is ignored, as an unknown parameter is.
    }
  }
  return { id, parameters };
}

export function href(id: string, parameters: Parameters = {}): string {
  const pairs = Object.entries(parameters).filter(([, value]) => value !== '').map(([key, value]) => `~${key}_${encode(value)}`);
  return `#${id}${pairs.join('')}`;
}

/** The run tabs, which all take the same `run` parameter. */
export const runTabs = ['run-now', 'run-history', 'run-failure', 'run-messages', 'run-payloads', 'run-actions'];

/** The one workflow in the sample that continues as new, and so has a chain page. */
export const chainWorkflowId = 'account-mwocumce';

/** A link to a run, by workflow ID and, where known, run ID. */
export function runHref(target: { workflowId: string; runId?: string }, tab = 'run-now', extra: Parameters = {}): string {
  const matches = (item: { workflowId: string; runId: string }) => item.workflowId === target.workflowId && (!target.runId || item.runId === target.runId);
  const captured = Object.entries(runs).find(([, sample]) => matches(sample))?.[0];
  // A link into a run opens it as the run is: one that has ended opens as ended, so a run listed as Failed never opens as Running.
  const ended = (status: string | undefined) => (status && status !== 'Running' ? { scenario: 'closed' } : {});
  if (captured) return href(tab, { run: captured, ...ended(runs[captured].status), ...extra });
  const known = executions.find(matches);
  if (known) return href('run-now', { run: known.historyId, ...ended(known.status) });
  return href('run-now', { workflow: target.workflowId, ...(target.runId && { runid: target.runId }) });
}

/** A link to a workflow: its chain when it continues as new, otherwise every run with its ID. */
export function workflowHref(workflowId: string): string {
  return workflowId === chainWorkflowId ? href('workflow-chain') : executionsHref(`WorkflowId = '${workflowId}'`);
}

export const executionsHref = (query: string) => href('executions', { query });
export const taskQueueHref = (queue: string, extra: Parameters = {}) => href('task-queue', { queue, ...extra });
/** A build of the orders deployment, marked in its version list. */
export const buildHref = (build: string) => href('deployments', { build });
export const namespaceHref = (namespace: string) => href('attention', namespace === 'default' ? {} : { namespace });

/** The task queue a captured run started on, from its first event. */
export function taskQueueOf(historyId: string): string | undefined {
  const attributes = runs[historyId]?.events[0]?.attributes as Record<string, unknown> | undefined;
  const started = (attributes?.workflowExecutionStartedEventAttributes ?? attributes?.attributes) as { taskQueue?: string | { name?: string } } | undefined;
  const queue = started?.taskQueue;
  return typeof queue === 'string' ? queue : queue?.name;
}

/** The run an event points at, when it names another execution: a child, or the run continued into. */
export function relatedRunOf(attributes: unknown, workflowId: string): { workflowId: string; runId?: string; href: string } | undefined {
  const text = JSON.stringify(attributes ?? {});
  const next = /"newExecutionRunId":\s*"([^"]+)"/.exec(text)?.[1];
  if (next) return { workflowId, runId: next, href: runHref({ workflowId, runId: next }) };
  const execution = /"workflowExecution":\s*\{\s*"workflowId":\s*"([^"]+)"(?:,\s*"runId":\s*"([^"]+)")?/.exec(text);
  const initiated = /"(?:startChildWorkflowExecutionInitiatedEventAttributes|attributes)":\s*\{[^{}]*?"workflowId":\s*"([^"]+)"/.exec(text);
  const otherId = execution?.[1] ?? initiated?.[1];
  if (!otherId || otherId === workflowId) return undefined;
  const runId = execution?.[2];
  return { workflowId: otherId, ...(runId && { runId }), href: runHref({ workflowId: otherId, runId }) };
}

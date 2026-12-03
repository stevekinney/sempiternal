import type { TemporalUiHost } from '../../../host/types.js';
import { resolveLink } from '../../../host/links.js';
import type { NexusEndpointTarget } from '../operations.js';

/**
 * The pages a worker target links to: its namespace and its Nexus task queue. Each is `undefined`
 * when the host builds no link for that page, and both are `undefined` for any other target.
 */
export function targetLinks(
  host: TemporalUiHost,
  target: NexusEndpointTarget,
): { namespaceHref: string | undefined; queueHref: string | undefined } {
  if (target.type !== 'worker')
    return { namespaceHref: undefined, queueHref: undefined };
  const { connectionId } = host.scope;
  return {
    namespaceHref: resolveLink(host.links, 'attention', {
      connectionId,
      namespace: target.namespace,
    }),
    queueHref: resolveLink(host.links, 'task-queue', {
      connectionId,
      namespace: target.namespace,
      taskQueue: target.taskQueue,
      taskType: 'nexus',
    }),
  };
}

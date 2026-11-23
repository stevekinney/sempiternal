import { matchRoute, type RouteMatch } from '../route-registry.js';

/** What the current URL puts in scope: the identifiers the shell and the switchers care about. */
export type ShellScope = {
  routeId: string | undefined;
  match: RouteMatch | undefined;
  connectionId: string | undefined;
  namespace: string | undefined;
  workflowId: string | undefined;
  runId: string | undefined;
};

/** Reads scope from the raw, still percent-encoded pathname, one segment at a time. */
export function scopeOf(rawPathname: string): ShellScope {
  const match = matchRoute(rawPathname);
  const parameters = match?.parameters ?? {};
  return {
    routeId: match?.entry.id,
    match,
    connectionId: parameters.connectionId,
    namespace: parameters.namespace,
    workflowId: parameters.workflowId,
    runId: parameters.runId,
  };
}

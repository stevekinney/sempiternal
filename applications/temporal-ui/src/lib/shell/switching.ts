import { routeRegistry } from '../generated/routes.js';
import { buildPath, matchRoute } from '../route-registry.js';

const scopeParameters = new Set(['connectionId', 'namespace']);

/** Choosing a connection always lands on that connection's namespaces. */
export function connectionTarget(connectionId: string): string {
  return `/connections/${encodeURIComponent(connectionId)}/namespaces`;
}

/**
 * Choosing a namespace keeps the current route when the route has no namespace-specific
 * parameters (executions, settings, the schedules list and so on), and otherwise goes to the
 * attention route of the chosen namespace.
 */
export function namespaceTarget(
  rawPathname: string,
  connectionId: string,
  namespace: string,
): string {
  const parameters = { connectionId, namespace };
  const match = matchRoute(rawPathname);
  const keeps =
    match !== undefined &&
    match.entry.parameters.includes('namespace') &&
    Object.keys(match.parameters).every((name) => scopeParameters.has(name));
  const attention = routeRegistry.find((entry) => entry.id === 'attention');
  const target = keeps ? match.entry : attention;
  return (
    (target === undefined ? undefined : buildPath(target, parameters)) ??
    connectionTarget(connectionId)
  );
}

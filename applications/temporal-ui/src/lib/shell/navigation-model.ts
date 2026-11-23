import { routeRegistry } from '../generated/routes.js';
import { buildPath } from '../route-registry.js';
import type { ShellScope } from './scope.js';

/** The six groups the shell shows, in order. The prototype's Design group is not shipped. */
export const navigationGroupNames = [
  'Connection',
  'Namespace',
  'Executions',
  'Workflow run',
  'Platform',
  'Namespace administration',
] as const;

export type NavigationItem = {
  id: string;
  label: string;
  href: string;
  active: boolean;
};
export type NavigationGroup = {
  name: (typeof navigationGroupNames)[number];
  items: NavigationItem[];
  /** True when nothing in the group applies yet, for example a run group before a run is open. */
  disabled: boolean;
};

/** The label of the collapsible that holds the navigation at phone width. */
export const collapsedNavigationLabel = 'All pages';

/**
 * Builds the grouped navigation for the current scope. A page appears only when every parameter
 * its link needs is in scope (the five required-parameter pages link to their list), so the
 * Workflow run group fills in only once a run is open. Every group is always returned, so the six
 * headings are stable.
 */
export function buildNavigation(scope: ShellScope): NavigationGroup[] {
  const parameters: Record<string, string | undefined> = {
    connectionId: scope.connectionId,
    namespace: scope.namespace,
    workflowId: scope.workflowId,
    runId: scope.runId,
  };
  return navigationGroupNames.map((name) => {
    const items = routeRegistry
      .filter((entry) => entry.kitPage && entry.group === name)
      .flatMap((entry): NavigationItem[] => {
        const href = buildPath(entry, parameters);
        return href === undefined
          ? []
          : [
              {
                id: entry.id,
                label: entry.label,
                href,
                active: entry.id === scope.routeId,
              },
            ];
      });
    return { name, items, disabled: items.length === 0 };
  });
}

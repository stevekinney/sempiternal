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
  /** Present when every parameter the link needs is in scope. */
  href: string | undefined;
  /** Why the page cannot open yet, present exactly when `href` is not. */
  unavailableReason: string | undefined;
  active: boolean;
};
export type NavigationGroup = {
  name: (typeof navigationGroupNames)[number];
  items: NavigationItem[];
  /** True when no page in the group can open yet, for example the run group before a run is open. */
  disabled: boolean;
};

/** The name of the menu button and the drawer that hold the navigation at phone width. */
export const phoneNavigationLabel = 'All pages';

/** What the person has to open first, by the route parameter that is missing. */
const missingParameterReasons: Record<string, string> = {
  connectionId: 'Choose a connection first',
  namespace: 'Choose a namespace first',
  workflowId: 'Open a workflow first',
  runId: 'Open a workflow run first',
  activityId: 'Open a standalone activity first',
  operationId: 'Open a standalone Nexus operation first',
  taskQueue: 'Open a task queue first',
  taskType: 'Open a task queue first',
  workflowType: 'Open a workflow type first',
};

function unavailableReason(
  entry: { kitPattern: string; listKitPattern?: string },
  parameters: Record<string, string | undefined>,
): string {
  const pattern = entry.listKitPattern ?? entry.kitPattern;
  for (const segment of pattern.split('/')) {
    if (!segment.startsWith(':')) continue;
    const name = segment.slice(1);
    const value = parameters[name];
    if (value === undefined || value === '')
      return missingParameterReasons[name] ?? 'Open what this page shows first';
  }
  return 'Open what this page shows first';
}

/**
 * Builds the grouped navigation for the current scope. Every page is always listed, as the design
 * lists it. A page links when every parameter its link needs is in scope (the five
 * required-parameter pages link to their list), and otherwise it is listed without a link and with
 * the reason it cannot open yet. Every group is always returned, so the six headings are stable.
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
      .map((entry): NavigationItem => {
        const href = buildPath(entry, parameters);
        return {
          id: entry.id,
          label: entry.label,
          href,
          unavailableReason:
            href === undefined
              ? unavailableReason(entry, parameters)
              : undefined,
          active: entry.id === scope.routeId,
        };
      });
    return {
      name,
      items,
      disabled: items.every((item) => item.href === undefined),
    };
  });
}

import { routeRegistry, type RouteRegistryEntry } from '../generated/routes.js';
import { buildPath } from '../route-registry.js';
import type { ShellScope } from './scope.js';

/**
 * The navigation shows only the level the person is on: the pages of one connection, or the pages
 * of one namespace. A page that is a detail of a list, a run's tabs included, is reached from its
 * list or from a link and is never a row, and a row that cannot open is never listed. So the menu
 * has no disabled rows and never needs to say why.
 */
export type NavigationItem = {
  id: string;
  label: string;
  href: string;
  /** True for the page the person is on, or for the list a detail page belongs under. */
  active: boolean;
};

export type NavigationModel = {
  /** The level the rows belong to. */
  heading: string;
  /**
   * A way back up one level, present inside a namespace. It says where it goes, the connection's
   * namespaces, and names that connection as an identifier, so a person can tell what `local` is.
   */
  up?: { label: string; identifier: string; href: string };
  items: NavigationItem[];
};

/** The name of the menu button and the drawer that hold the navigation at phone width. */
export const phoneNavigationLabel = 'Pages';

/** The part of a connection profile the navigation needs to decide whether its pages can open. */
export type NavigationProfile = { id: string; error?: unknown };

const byId = new Map(routeRegistry.map((entry) => [entry.id, entry]));

function itemsAt(
  level: 'connection' | 'namespace',
  parameters: Record<string, string | undefined>,
  current: RouteRegistryEntry | undefined,
): NavigationItem[] {
  const owner =
    current === undefined
      ? undefined
      : current.menu
        ? current
        : byId.get(current.parent ?? '');
  return routeRegistry
    .filter((entry) => entry.kitPage && entry.menu && entry.level === level)
    .flatMap((entry) => {
      const href = buildPath(entry, parameters);
      return href === undefined
        ? []
        : [
            {
              id: entry.id,
              label: entry.label,
              href,
              active: entry.id === owner?.id,
            },
          ];
    });
}

/**
 * Builds the navigation for the current scope.
 *
 * - Inside a namespace: that namespace's pages, with a way back to its connection.
 * - On a connection's pages: the connection's pages.
 * - On the chooser (`/connections`), before a connection is chosen: the connection's pages for the
 *   first profile, the one the page and its reads already use, but only when that profile can be
 *   read. With no profile, or a first profile that failed to load, the only row is Connections,
 *   because no other page has a connection to open.
 * - Under a connection no profile names: the only row is Connections. The page is not found, and
 *   none of that connection's pages could read anything.
 */
export function buildNavigation(
  scope: ShellScope,
  profiles: readonly NavigationProfile[] = [],
): NavigationModel {
  const current =
    scope.routeId === undefined ? undefined : byId.get(scope.routeId);
  const connectionId = scope.connectionId;
  if (
    connectionId !== undefined &&
    !profiles.some((profile) => profile.id === connectionId)
  )
    return connectionsOnly(current);
  if (
    connectionId !== undefined &&
    scope.namespace !== undefined &&
    current?.level === 'namespace'
  ) {
    const parameters = { connectionId, namespace: scope.namespace };
    return {
      heading: 'Namespace',
      up: {
        label: 'Namespaces in connection',
        identifier: connectionId,
        href:
          buildPath(
            { kitPattern: '/connections/:connectionId/namespaces' },
            parameters,
          ) ?? '/connections',
      },
      items: itemsAt('namespace', parameters, current),
    };
  }
  const first = profiles[0];
  const chosen =
    connectionId ??
    (first !== undefined && first.error === undefined ? first.id : undefined);
  if (chosen === undefined) return connectionsOnly(current);
  return {
    heading: connectionId === undefined ? `Pages for ${chosen}` : 'Connection',
    items: itemsAt('connection', { connectionId: chosen }, current),
  };
}

/** The navigation when no connection can be opened: the one row is Connections. */
function connectionsOnly(
  current: RouteRegistryEntry | undefined,
): NavigationModel {
  return {
    heading: 'Connections',
    items: itemsAt('connection', {}, current).filter(
      (item) => item.id === 'connections',
    ),
  };
}

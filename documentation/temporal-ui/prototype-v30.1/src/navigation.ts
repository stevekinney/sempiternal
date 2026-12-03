// The navigation shows only the level the person is on. A connection has its own pages and a
// namespace has its own pages; a page that is a detail of a list is reached from that list, so the
// menu never offers a page you cannot open from where you stand.
import { routeById, routes, type RouteDefinition } from './routes';

export const connectionNames: Record<string, string> = { local: 'Local development server', staging: 'Staging', work: 'Work' };

export type NavigationItem = { id: string; label: string; href: string; active: boolean };
export type NavigationModel = {
  /** A way back up one level, when there is a level above. */
  up?: { label: string; href: string };
  /** The level the rows belong to, named for the connection or namespace. */
  heading: string;
  items: NavigationItem[];
};

/**
 * At `/connections`, before one is chosen, the menu shows the connection-level pages for the
 * remembered connection (the one the scope switcher holds, the first profile at first): it keeps
 * every row usable, and it matches where Namespaces and the rest would lead on the next click.
 */
export function navigationFor(current: string, connection: string, namespace: string): NavigationModel {
  const route = routeById.get(current)!;
  const at = (level: 'connection' | 'namespace', heading: string, up?: NavigationModel['up']): NavigationModel => {
    const owner: RouteDefinition | undefined = route.menu ? route : routeById.get(route.parent ?? '');
    return {
      up,
      heading,
      items: routes.filter((item) => item.menu && item.level === level).map((item) => ({ id: item.id, label: item.label, href: `#${item.id}`, active: item.id === owner?.id })),
    };
  };
  if (route.level === 'namespace') return at('namespace', 'Namespace', { label: connectionNames[connection] ?? connection, href: '#namespaces' });
  if (route.level === 'connection') return at('connection', connectionNames[connection] ?? connection);
  // The design and its redirect are the prototype's own pages: they list every page, by level.
  return { heading: 'Every page in the prototype', items: routes.map((item) => ({ id: item.id, label: item.label, href: `#${item.id}`, active: item.id === current })) };
}

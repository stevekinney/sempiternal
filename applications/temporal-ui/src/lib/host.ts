// Builds the kit host contract from the route registry. Every kit page gets an href builder, so
// this application links every page to every other. A different host could pass fewer builders
// (or none) and the pages would render plain text instead.

import type {
  PageLinks,
  TemporalUiHost,
  TemporalUiSearch,
} from '@temporal-toolkit/components';
import { routeRegistry } from './generated/routes.js';
import { buildPath } from './route-registry.js';

export function createPageLinks(): PageLinks {
  const links: Record<
    string,
    (parameters: Record<string, string | undefined>) => string | undefined
  > = {};
  for (const entry of routeRegistry) {
    if (entry.kitPage)
      links[entry.id] = (parameters) => buildPath(entry, parameters);
  }
  return links as PageLinks;
}

export type HostBindings = {
  connectionId: string;
  namespace: string | undefined;
  search: () => TemporalUiSearch;
  navigate: (href: string, options?: { replace?: boolean }) => void;
  setSearch: (partial: Record<string, string | undefined>) => void;
};

export function createHost(bindings: HostBindings): TemporalUiHost {
  return {
    scope: {
      connectionId: bindings.connectionId,
      ...(bindings.namespace === undefined
        ? {}
        : { namespace: bindings.namespace }),
    },
    links: createPageLinks(),
    navigate: bindings.navigate,
    get search() {
      return bindings.search();
    },
    setSearch: bindings.setSearch,
  };
}

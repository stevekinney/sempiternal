import type { VisibilityCriteria } from 'sempiternal-web';
import type { TemporalUiHost } from '../../../host/types.js';

/** The search parameters this page owns. The host owns the URL, the page owns these names. */
export const queryParameter = 'query';
export const viewParameter = 'view';
export const enrichParameter = 'enrich';

/**
 * The URL as the committed search state, the way `createVisibilityNavigation` in
 * `temporal-svelte/kit` does it, but through the host so the kit never imports SvelteKit. The
 * criteria's namespace is always the host's scope, never a `namespace` parameter in the address, so
 * a link cannot point this page at a namespace the host did not grant.
 */
export function createSearchNavigation(host: () => TemporalUiHost) {
  return {
    readCriteria(): VisibilityCriteria {
      const current = host();
      return {
        namespace: current.scope.namespace ?? '',
        query: current.search.get(queryParameter) ?? '',
      };
    },
    /** Commits a query to the address. Choosing a query by hand leaves any saved view. */
    commitCriteria(criteria: VisibilityCriteria): void {
      host().setSearch({
        [queryParameter]: criteria.query === '' ? undefined : criteria.query,
        [viewParameter]: undefined,
        [enrichParameter]: undefined,
      });
    },
  };
}

/** The name of the saved view the address asks for, if any. */
export function readViewName(host: TemporalUiHost): string | undefined {
  const name = host.search.get(viewParameter);
  return name === null || name === '' ? undefined : name;
}

export function readEnrich(host: TemporalUiHost): boolean {
  return host.search.get(enrichParameter) === 'on';
}

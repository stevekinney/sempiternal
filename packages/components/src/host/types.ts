import type { PageLinks } from '../generated/links.js';

/** What a host grants a page: a connection, and for namespace pages the namespace too. */
export type TemporalUiScope = {
  connectionId: string;
  namespace?: string;
};

/** The read side of the URL's search parameters, which a host may back with a read-only object. */
export type TemporalUiSearch = Pick<
  URLSearchParams,
  | 'get'
  | 'getAll'
  | 'has'
  | 'keys'
  | 'values'
  | 'entries'
  | 'forEach'
  | 'toString'
>;

export type NavigateOptions = { replace?: boolean };

/**
 * Everything a kit page needs from the application around it. The host owns routing and scope;
 * pages own their search parameter names. A page never takes its scope as a prop, so it cannot be
 * pointed at a scope the host did not grant.
 */
export type TemporalUiHost = {
  scope: TemporalUiScope;
  /** One optional href builder per page. A page links only when the builder exists and returns a string. */
  links: PageLinks;
  navigate(href: string, options?: NavigateOptions): void;
  /** The current search parameters. Reading it inside a component is reactive when the host's getter is. */
  search: TemporalUiSearch;
  /** Merges the given parameters into the URL; `undefined` removes one. */
  setSearch(partial: Record<string, string | undefined>): void;
};

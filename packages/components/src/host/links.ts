import type { PageLinkParameters, PageLinks } from '../generated/links.js';
import type { PageId } from '../generated/route-ids.js';

/**
 * Resolves a cross-link. Returns the href when the host supplied a builder for the page and it
 * returned a string, and `undefined` otherwise, in which case the caller renders plain text.
 */
export function resolveLink<Id extends PageId>(
  links: PageLinks,
  id: Id,
  parameters: PageLinkParameters[Id],
): string | undefined {
  const builder = links[id] as
    ((parameters: PageLinkParameters[Id]) => string | undefined) | undefined;
  if (builder === undefined) return undefined;
  const href = builder(parameters);
  return typeof href === 'string' ? href : undefined;
}

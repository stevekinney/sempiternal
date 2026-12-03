import { error } from '@sveltejs/kit';
import { matchRoute } from './route-registry.js';

export type UnbuiltRoute = {
  status: 'unbuilt';
  routeId: string;
  label: string;
  pattern: string;
  parameters: Record<string, string>;
};

/**
 * What the catch-all route serves for a path no page claims: the registry entry it matches, or 404.
 * The raw pathname is matched one segment at a time, so an identifier holding an encoded slash is
 * one parameter rather than two path segments.
 */
export function loadUnbuilt(rawPathname: string): UnbuiltRoute {
  const match = matchRoute(rawPathname);
  if (match === undefined) error(404, 'Not found');
  return {
    status: 'unbuilt',
    routeId: match.entry.id,
    label: match.entry.label,
    pattern:
      match.form === 'list' && match.entry.listKitPattern !== undefined
        ? match.entry.listKitPattern
        : match.entry.kitPattern,
    parameters: match.parameters,
  };
}

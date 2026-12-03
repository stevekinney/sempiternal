// The design rows of a route: `<route-id>#<slug>` for each designed state (every prototype state
// string and every state the page codes), plus one `<route-id>#layout` row. Shared by the design
// audit and the design review checks so they agree on what a row is.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type ManifestRoute = {
  id: string;
  shipped: boolean;
  states: string[];
  codedStates: { id: string; text: string }[];
};

export const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .split('-')
    .slice(0, 8)
    .join('-');

export function rowIdsFor(route: ManifestRoute): string[] {
  return [
    `${route.id}#layout`,
    ...route.states.map((state) => `${route.id}#${slugOf(state)}`),
    ...route.codedStates.map((state) => `${route.id}#${state.id}`),
  ];
}

export function loadManifest(repositoryRoot: string): ManifestRoute[] {
  return (
    JSON.parse(
      readFileSync(
        join(repositoryRoot, 'packages/components/route-manifest.json'),
        'utf8',
      ),
    ) as { routes: ManifestRoute[] }
  ).routes;
}

export function loadDepartureIds(repositoryRoot: string): Set<string> {
  const file = JSON.parse(
    readFileSync(
      join(repositoryRoot, 'packages/components/accepted-departures.json'),
      'utf8',
    ),
  ) as { departures: { id: string }[] };
  return new Set(file.departures.map((departure) => departure.id));
}

/**
 * `--routes a,b` selects routes, `--routes all` every shipped route, `--routes none` none; the
 * design page ships no rows.
 */
export function selectedRoutes(
  argument: string | undefined,
  routes: ManifestRoute[],
): ManifestRoute[] {
  if (argument === undefined)
    throw new Error('Pass --routes <ids>, or --routes none.');
  if (argument === 'none') return [];
  if (argument === 'all') return routes.filter((route) => route.shipped);
  const wanted = argument.split(',').map((id) => id.trim());
  const unknown = wanted.filter(
    (id) => !routes.some((route) => route.id === id),
  );
  if (unknown.length > 0)
    throw new Error(`Unknown route ids: ${unknown.join(', ')}`);
  return routes.filter((route) => wanted.includes(route.id) && route.shipped);
}

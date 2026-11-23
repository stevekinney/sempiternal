// Matching and building paths against the generated route registry. Pure functions, no
// SvelteKit imports, so the shell and the catch-all share one definition of "which page is this".

import { routeRegistry, type RouteRegistryEntry } from './generated/routes.js';

export type RouteMatch = {
  entry: RouteRegistryEntry;
  /** `list` when the path matched the list pattern of a required-parameter route. */
  form: 'detail' | 'list';
  parameters: Record<string, string>;
};

const segmentsOf = (path: string) => path.split('/').slice(1);

function matchPattern(
  kitPattern: string,
  rawPath: string,
): Record<string, string> | undefined {
  const pattern = segmentsOf(kitPattern);
  const path = segmentsOf(rawPath === '/' ? '/' : rawPath.replace(/\/$/, ''));
  if (kitPattern === '/') return rawPath === '/' ? {} : undefined;
  if (pattern.length !== path.length) return undefined;
  const parameters: Record<string, string> = {};
  for (const [index, segment] of pattern.entries()) {
    const actual = path[index] ?? '';
    if (segment.startsWith(':')) {
      // Each segment is decoded on its own, so an identifier that holds an encoded slash stays one segment.
      let decoded: string;
      try {
        decoded = decodeURIComponent(actual);
      } catch {
        return undefined;
      }
      if (decoded === '') return undefined;
      parameters[segment.slice(1)] = decoded;
    } else if (segment !== actual) {
      return undefined;
    }
  }
  return parameters;
}

/** Matches a raw (still percent-encoded) pathname. Literal segments win over parameters. */
export function matchRoute(rawPathname: string): RouteMatch | undefined {
  const candidates: (RouteMatch & { literals: number })[] = [];
  for (const entry of routeRegistry) {
    const detail = matchPattern(entry.kitPattern, rawPathname);
    if (detail !== undefined) {
      candidates.push({
        entry,
        form: 'detail',
        parameters: detail,
        literals: literalCount(entry.kitPattern),
      });
    }
    if (entry.listKitPattern !== undefined) {
      const list = matchPattern(entry.listKitPattern, rawPathname);
      if (list !== undefined) {
        candidates.push({
          entry,
          form: 'list',
          parameters: list,
          literals: literalCount(entry.listKitPattern),
        });
      }
    }
  }
  candidates.sort((first, second) => second.literals - first.literals);
  const best = candidates[0];
  return best === undefined
    ? undefined
    : { entry: best.entry, form: best.form, parameters: best.parameters };
}

const literalCount = (pattern: string) =>
  segmentsOf(pattern).filter((segment) => !segment.startsWith(':')).length;

/** Builds the href for a route, encoding each parameter as one path segment. */
export function buildPath(
  entry: Pick<RouteRegistryEntry, 'kitPattern' | 'listKitPattern'>,
  parameters: Record<string, string | undefined>,
): string | undefined {
  const pattern =
    entry.listKitPattern !== undefined &&
    !hasAllParameters(entry.kitPattern, parameters)
      ? entry.listKitPattern
      : entry.kitPattern;
  const segments: string[] = [];
  for (const segment of segmentsOf(pattern)) {
    if (!segment.startsWith(':')) {
      segments.push(segment);
      continue;
    }
    const value = parameters[segment.slice(1)];
    if (value === undefined || value === '') return undefined;
    segments.push(encodeURIComponent(value));
  }
  return pattern === '/' ? '/' : `/${segments.join('/')}`;
}

function hasAllParameters(
  pattern: string,
  parameters: Record<string, string | undefined>,
): boolean {
  return segmentsOf(pattern)
    .filter((segment) => segment.startsWith(':'))
    .every((segment) => (parameters[segment.slice(1)] ?? '') !== '');
}

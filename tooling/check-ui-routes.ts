// Every built kit page needs an application route at its pattern (and its list pattern), and the
// application may hold no page route for an id the manifest does not know. Routes are generated
// from the manifest, so this keeps the two sides from drifting apart.
//
// Usage: node tooling/check-ui-routes.ts [--root <repository root>]

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

type ManifestRoute = {
  id: string;
  pattern: string;
  listPattern?: string;
  kitPage: boolean;
};

/**
 * Directories under `src/routes` that hold pages for the application itself, not for a manifest
 * route. `product` holds the product information pages, which read no Temporal data.
 */
export const applicationOnlyDirectories = [
  '[...unbuilt]',
  'harness',
  'product',
];

const bracket = (pattern: string) => pattern.replace(/:([A-Za-z]+)/g, '[$1]');

function* pageDirectories(
  directory: string,
  base = directory,
): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(directory, entry.name);
    if (existsSync(join(path, '+page.svelte')))
      yield `/${relative(base, path)}`;
    yield* pageDirectories(path, base);
  }
}

export function checkRoutes(repositoryRoot: string): string[] {
  const kit = join(repositoryRoot, 'packages/components');
  const routes = join(repositoryRoot, 'applications/temporal-ui/src/routes');
  const manifest = JSON.parse(
    readFileSync(join(kit, 'route-manifest.json'), 'utf8'),
  ) as { routes: ManifestRoute[] };
  const problems: string[] = [];
  const known = new Set<string>();
  for (const route of manifest.routes) {
    if (route.pattern === '') continue;
    known.add(bracket(route.pattern));
    if (route.listPattern !== undefined) known.add(bracket(route.listPattern));
    const built = existsSync(join(kit, 'src/pages', route.id, 'index.ts'));
    if (!built || !route.kitPage) continue;
    for (const pattern of [route.pattern, route.listPattern].filter(
      (value): value is string => value !== undefined,
    )) {
      if (!existsSync(join(routes, bracket(pattern), '+page.svelte'))) {
        problems.push(
          `${route.id} is built but has no +page.svelte at src/routes${bracket(pattern)}`,
        );
      }
    }
  }
  if (!existsSync(routes)) return problems;
  for (const directory of pageDirectories(routes)) {
    if (
      applicationOnlyDirectories.some(
        (name) => directory === `/${name}` || directory.startsWith(`/${name}/`),
      )
    )
      continue;
    if (!known.has(directory))
      problems.push(
        `src/routes${directory} has a +page.svelte for an id the manifest does not know`,
      );
  }
  return problems;
}

if (import.meta.main) {
  const index = process.argv.indexOf('--root');
  const problems = checkRoutes(
    index === -1
      ? join(import.meta.dirname, '..')
      : (process.argv[index + 1] ?? ''),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log('The application routes match the manifest.');
  process.exit(problems.length === 0 ? 0 : 1);
}

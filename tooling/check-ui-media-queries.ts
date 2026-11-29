// A page's layout is decided by the stylesheet, never by a JavaScript media query. The server has
// no window, so `new MediaQuery(query, false)` answers `false` there and a layout chosen from it
// is the desktop layout in the server's HTML: a phone paints it first and snaps to the phone layout
// once the app hydrates. This fails when a source outside the allowed list builds a `MediaQuery`
// or calls `matchMedia`, when an allowed source uses a media query's value in its template without
// being marked as created only after hydration, and when an allowed entry no longer uses one.
//
// A value derived from a query (`$derived(narrow.current || ...)`) counts as the query. The
// `after-hydration` entries are not read for template use: the component is only created after
// hydration, which the first-paint spec (`tests/stubbed/shell/first-paint.spec.ts`) holds.
//
// Allowed uses are in `allowedUses` below, each with its reason:
// - `behaviour`: the query drives an effect, never the markup, and is safe to start `false`.
// - `after-hydration`: the component is created only after hydration (it draws what the page
//   read through the gateway, or it is opened by a person), so the browser's real answer is read
//   at creation and no server-rendered markup is ever decided by it.
//
// Usage: node tooling/check-ui-media-queries.ts [--root <repository root>]

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export type AllowedUse = {
  kind: 'behaviour' | 'after-hydration';
  reason: string;
};

export const allowedUses: Record<string, AllowedUse> = {
  'applications/temporal-ui/src/lib/shell/shell.svelte': {
    kind: 'behaviour',
    reason:
      'closes the navigation drawer when the window grows past the width where the pages stand in the menu; the sidebar, menu button and review room are CSS',
  },
  'packages/components/src/pages/task-queue/components/fleet-scaling.svelte': {
    kind: 'after-hydration',
    reason:
      'the fleet review is opened by a person, so it never renders on the server; its drawer is a bottom sheet or a side panel by the width at that moment',
  },
  'packages/components/src/components/plan-review.svelte': {
    kind: 'after-hydration',
    reason:
      'a review is opened by a person, so it never renders on the server; its drawer is a bottom sheet or a side panel by the width at that moment',
  },
  'packages/components/src/pages/executions/executions-page.svelte': {
    kind: 'after-hydration',
    reason:
      'the stacked cards and their select-all row draw rows the page read through the gateway; the server renders only the loading shape, which is CSS',
  },
  'packages/components/src/pages/run-history/run-history-page.svelte': {
    kind: 'after-hydration',
    reason:
      'the phone list and the table, and the table dropping its Kind column where it is tight, draw events the page read through the gateway; the server renders only the loading shape, which is CSS',
  },
  'packages/components/src/pages/run-history/components/event-drawer.svelte': {
    kind: 'after-hydration',
    reason:
      'an event is opened by a person or an address after the page has read its events, so it never renders on the server; its drawer is a bottom sheet or a side panel by the width at that moment',
  },
  'packages/components/src/pages/run-payloads/run-payloads-page.svelte': {
    kind: 'after-hydration',
    reason:
      'the list beside the open payload, and the list that opens a payload in a sheet, draw payloads the page read through the gateway; the server renders only the loading shape, which is CSS',
  },
  'packages/components/src/components/run/frontier.svelte': {
    kind: 'after-hydration',
    reason:
      'the chart is drawn from what the run read, which arrives after hydration; it reads the real pointer when it is created',
  },
};

const roots = ['applications/temporal-ui/src', 'packages/components/src'];
const mediaQueryUse = /\bnew\s+MediaQuery\s*\(|\bmatchMedia\s*\(/;

function* sources(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (
        ['node_modules', 'generated', 'dist', '.svelte-kit'].includes(
          entry.name,
        )
      )
        continue;
      yield* sources(path);
    } else if (
      /\.(svelte|ts)$/.test(entry.name) &&
      !/\.(test|spec)\.ts$/.test(entry.name)
    )
      yield path;
  }
}

/** The template of a Svelte source: everything outside its script and style blocks. */
function template(source: string): string {
  return source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, '');
}

/** Names a source binds to a `new MediaQuery(...)`. */
function queryNames(source: string): string[] {
  return [
    ...source.matchAll(
      /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+MediaQuery\s*\(/g,
    ),
  ].map((match) => match[1] ?? '');
}

/**
 * Names whose value comes from a media query: the queries themselves, and any `$derived` that
 * reads one (or another such name), however many steps removed. A layout decided through
 * `const railless = $derived(narrow.current || ...)` is the same fault as reading `narrow.current`.
 */
function dependentNames(source: string): string[] {
  const names = new Set(queryNames(source));
  const derivations = [
    ...source.matchAll(
      /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*\$derived(?:\.by)?\(([\s\S]*?)\);/g,
    ),
  ];
  let grew = true;
  while (grew) {
    grew = false;
    for (const [, name = '', expression = ''] of derivations) {
      if (names.has(name)) continue;
      for (const known of names)
        if (new RegExp(`\\b${known}\\b`).test(expression)) {
          names.add(name);
          grew = true;
          break;
        }
    }
  }
  return [...names];
}

/** Problems one source has, given the use the list allows it (none when it is not listed). */
export function findProblems(
  file: string,
  source: string,
  allowed: AllowedUse | undefined,
): string[] {
  const uses = mediaQueryUse.test(source);
  if (!uses) {
    return allowed === undefined
      ? []
      : [
          `${file}: is on the allowed list but no longer uses a media query; remove the entry`,
        ];
  }
  if (allowed === undefined)
    return [
      `${file}: builds a MediaQuery or calls matchMedia. Decide the layout with CSS @media rules, or add the file to allowedUses in tooling/check-ui-media-queries.ts with its reason`,
    ];
  if (allowed.kind === 'after-hydration' || !file.endsWith('.svelte'))
    return [];
  const markup = template(source);
  const queries = new Set(queryNames(source));
  return dependentNames(source)
    .filter((name) =>
      new RegExp(
        queries.has(name) ? `\\b${name}\\.current\\b` : `\\b${name}\\b`,
      ).test(markup),
    )
    .map((name) =>
      queries.has(name)
        ? `${file}: ${name}.current is read in the template, which decides the layout in the server's HTML with the fallback`
        : `${file}: ${name} is derived from a media query and read in the template, which decides the layout in the server's HTML with the fallback`,
    );
}

export function checkMediaQueries(repositoryRoot: string): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const base of roots)
    for (const path of sources(join(repositoryRoot, base))) {
      const file = relative(repositoryRoot, path);
      seen.add(file);
      problems.push(
        ...findProblems(file, readFileSync(path, 'utf8'), allowedUses[file]),
      );
    }
  for (const file of Object.keys(allowedUses))
    if (!seen.has(file))
      problems.push(`${file}: is on the allowed list but does not exist`);
  return problems;
}

if (import.meta.main) {
  const at = process.argv.indexOf('--root');
  const repositoryRoot =
    at > 0 && process.argv[at + 1] !== undefined
      ? (process.argv[at + 1] as string)
      : join(import.meta.dirname, '..');
  const problems = checkMediaQueries(repositoryRoot);
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log('No layout is decided by a JavaScript media query.');
  process.exit(problems.length === 0 ? 0 : 1);
}

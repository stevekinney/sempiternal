// A table's row header names the row, and where it names an identifier (a namespace, an endpoint, a
// cluster, a profile) it is set in the monospace face at regular weight, the same on every table so
// one cannot drift from its siblings. This fails when:
//
// - a `rowHeader: true` column in a page source neither says `monospace: true` nor is a `custom`
//   column whose file renders the identifier in a `<code>` element, unless the column is a plain
//   label listed in `labelRowHeaders` below;
// - `FitTable` stops setting a row header at regular weight;
// - a page style gives an identifier class (`.name`, `.profile`) a heavier weight than that; or
// - a page's title is a snippet (the page title is an identifier: a task queue, a deployment, a
//   schedule or a batch id) that does not set the identifier in a `<code>` element.
//
// Usage: node tooling/check-ui-row-headers.ts [pages-directory] [fit-table-file]
//        (defaults to packages/components/src/pages and .../components/fit-table.svelte)

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');

/**
 * Row headers that hold plain words, not an identifier, so they keep the table's own face: the
 * name of an action or of a check. Keyed by the column's label.
 */
const labelRowHeaders = new Set(['Action', 'Check', 'Measure']);

type Problem = { line: number; message: string };

/** The `{ ... }` object literal that encloses the position, or undefined. */
function enclosingObject(
  source: string,
  position: number,
): { text: string; start: number } | undefined {
  let depth = 0;
  let start = -1;
  for (let at = position; at >= 0; at -= 1) {
    const character = source[at];
    if (character === '}') depth += 1;
    else if (character === '{') {
      if (depth === 0) {
        start = at;
        break;
      }
      depth -= 1;
    }
  }
  if (start < 0) return undefined;
  depth = 0;
  for (let at = start; at < source.length; at += 1) {
    const character = source[at];
    if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) return { text: source.slice(start, at + 1), start };
    }
  }
  return undefined;
}

/** Every identifier row header in one page source that is not set in monospace. */
export function findRowHeaderProblems(source: string): Problem[] {
  const problems: Problem[] = [];
  const lineAt = (position: number) =>
    source.slice(0, position).split('\n').length;
  for (const match of source.matchAll(/\browHeader:\s*true\b/g)) {
    const column = enclosingObject(source, match.index ?? 0);
    if (column === undefined) continue;
    const label = /\blabel:\s*['"`]([^'"`]*)['"`]/.exec(column.text)?.[1] ?? '';
    if (labelRowHeaders.has(label)) continue;
    if (/\bmonospace:\s*true\b/.test(column.text)) continue;
    if (/\bcustom:\s*true\b/.test(column.text) && /<code\b/.test(source))
      continue;
    problems.push({
      line: lineAt(column.start),
      message: `the "${label}" row header is an identifier and is not monospace (add monospace: true, or render it in <code> from a custom cell)`,
    });
  }
  return problems;
}

/**
 * The page titles in one page source that are an identifier and are not set in monospace. A title
 * that is a plain string is words and is left alone. A title drawn by a snippet (the
 * `{#snippet title()}` of a `PageHeader`, or a snippet named in its `title={...}`) holds an
 * identifier, and the identifier is set in a `<code>` element, which the stylesheet draws in the
 * monospace face.
 */
export function findTitleProblems(source: string): Problem[] {
  const problems: Problem[] = [];
  const lineAt = (position: number) =>
    source.slice(0, position).split('\n').length;
  const check = (name: string, text: string, at: number) => {
    if (!/<code\b/.test(text))
      problems.push({
        line: lineAt(at),
        message: `the page title snippet "${name}" is an identifier and is not monospace (set it in <code>)`,
      });
  };
  const snippetIn = (scope: string, offset: number, name: string) => {
    const start = new RegExp(
      `\\{#snippet\\s+${name}\\s*\\(\\s*\\)\\s*\\}`,
    ).exec(scope);
    if (start === null) return;
    const from = start.index + start[0].length;
    const end = scope.indexOf('{/snippet}', from);
    check(
      name,
      scope.slice(from, end < 0 ? scope.length : end),
      offset + start.index,
    );
  };
  for (const header of source.matchAll(
    /<PageHeader\b[\s\S]*?(?:<\/PageHeader>|\/>)/g,
  )) {
    const text = header[0];
    const offset = header.index ?? 0;
    // A snippet named `title` inside the header is the title.
    snippetIn(text, offset, 'title');
    // A title that names a snippet declared elsewhere in the file.
    const named = /\btitle=\{\s*([A-Za-z_]\w*)(?:\s+as\s+Snippet)?\s*\}/.exec(
      text,
    );
    if (named?.[1] !== undefined) snippetIn(source, 0, named[1]);
  }
  return problems;
}

/** Style rules in one page source that give an identifier class a weight above regular. */
export function findWeightProblems(source: string): Problem[] {
  const problems: Problem[] = [];
  const lineAt = (position: number) =>
    source.slice(0, position).split('\n').length;
  for (const rule of source.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const selector = rule[1] ?? '';
    if (!/\.(?:name|profile)\b/.test(selector)) continue;
    const weight = /font-weight:\s*([^;]+);/.exec(rule[2] ?? '')?.[1]?.trim();
    if (weight !== undefined && weight !== '400' && weight !== 'normal')
      problems.push({
        line: lineAt(rule.index ?? 0),
        message: `${selector.trim()} sets font-weight ${weight}; an identifier in a row header is regular weight`,
      });
  }
  return problems;
}

/** Whether `FitTable` sets a row header and the link in it at regular weight, in one rule. */
export function fitTableSetsRegularWeight(source: string): boolean {
  return [...source.matchAll(/([^{}]*)\{([^{}]*)\}/g)].some(
    (rule) =>
      /th\[scope=['"]row['"]\]\s+a\b/.test(rule[1] ?? '') &&
      /th\[scope=['"]row['"]\]\s*\)?\s*,/.test(rule[1] ?? '') &&
      /font-weight:\s*(?:400|normal)\s*;/.test(rule[2] ?? ''),
  );
}

function* svelteFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'generated', 'dist'].includes(entry.name)) continue;
      yield* svelteFiles(path);
    } else if (entry.name.endsWith('.svelte')) yield path;
  }
}

export function checkRowHeaders(
  pagesDirectory: string,
  fitTableFile: string,
): string[] {
  const problems: string[] = [];
  if (!fitTableSetsRegularWeight(readFileSync(fitTableFile, 'utf8')))
    problems.push(
      `${relative(root, fitTableFile)}: FitTable does not set th[scope='row'] and the link in it to font-weight 400`,
    );
  for (const file of svelteFiles(pagesDirectory)) {
    const source = readFileSync(file, 'utf8');
    for (const problem of [
      ...findRowHeaderProblems(source),
      ...findWeightProblems(source),
      ...findTitleProblems(source),
    ])
      problems.push(
        `${relative(root, file)}:${problem.line}: ${problem.message}`,
      );
  }
  return problems;
}

if (import.meta.main) {
  const [pagesDirectory, fitTableFile] = process.argv.slice(2);
  const problems = checkRowHeaders(
    pagesDirectory ?? join(root, 'packages/components/src/pages'),
    fitTableFile ??
      join(root, 'packages/components/src/components/fit-table.svelte'),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log(
      'Every identifier row header and page title is monospace at regular weight.',
    );
  process.exit(problems.length === 0 ? 0 : 1);
}

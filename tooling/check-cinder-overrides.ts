// Cinder overrides are a budget, not a habit. The application's overrides live in one stylesheet,
// inside `@layer app.overrides`, so they beat Cinder's layers without unlayered CSS (which would
// beat every layer). This check fails when the stylesheet holds more rules than its budget allows
// or holds a rule outside the layer.
//
// The budget is not only that stylesheet. A kit component or a page that restyles a Cinder class
// (a `:global(.cinder-...)` rule in a component's style, or an unscoped rule in a .css file that
// names a `.cinder-` class or a `data-cinder` attribute) is a Cinder override too, so this check also
// finds every such rule in packages/components and applications/temporal-ui. Each one must be listed,
// with its file and selector, in documentation/temporal-ui/cinder-changes.md against a COR issue or
// a recorded Cinder gap (`[gap:key]`), and the check fails on any that is not, on a listing that no
// rule matches any more, and on a listing that names neither.
//
// Usage: node tooling/check-cinder-overrides.ts [--stylesheet <path>] [--budget <path>]
//        node tooling/check-cinder-overrides.ts --list   (prints every bridge it finds)

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const shell = join(root, 'applications/temporal-ui/src/lib/shell');

/** Strips comments, then counts the rules directly inside `@layer app.overrides { ... }`. */
export function inspectOverrides(css: string): {
  rules: number;
  outsideLayer: number;
} {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let rules = 0;
  let outsideLayer = 0;
  let insideOverrides = false;
  let preludeStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '{') {
      const prelude = text.slice(preludeStart, index).trim();
      if (depth === 0) {
        if (/^@layer\s+app\.overrides$/.test(prelude)) insideOverrides = true;
        else outsideLayer += 1;
      } else if (depth === 1 && insideOverrides) {
        rules += 1;
      }
      depth += 1;
      preludeStart = index + 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) insideOverrides = false;
      preludeStart = index + 1;
    } else if (character === ';') {
      preludeStart = index + 1;
    }
  }
  return { rules, outsideLayer };
}

/** Every selector of every rule in a stylesheet's text, at any depth of at-rules and nesting. */
export function selectorsOf(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors: string[] = [];
  const skipped: number[] = [];
  let depth = 0;
  let preludeStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '{') {
      const prelude = text.slice(preludeStart, index).trim();
      if (skipped.length === 0) {
        if (
          /^@(keyframes|font-face|property|-webkit-keyframes)\b/.test(prelude)
        )
          skipped.push(depth);
        else if (!prelude.startsWith('@') && prelude !== '')
          selectors.push(prelude);
      }
      depth += 1;
      preludeStart = index + 1;
    } else if (character === '}') {
      depth -= 1;
      if (skipped[skipped.length - 1] === depth) skipped.pop();
      preludeStart = index + 1;
    } else if (character === ';') {
      preludeStart = index + 1;
    }
  }
  return selectors;
}

/** A selector without Svelte's `:global(...)` wrappers and without stray whitespace. */
export function normalizeSelector(selector: string): string {
  let text = selector;
  for (;;) {
    const start = text.indexOf(':global(');
    if (start === -1) break;
    let depth = 0;
    let end = start + ':global'.length;
    for (; end < text.length; end += 1) {
      if (text[end] === '(') depth += 1;
      else if (text[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    text = `${text.slice(0, start)}${text.slice(start + ':global('.length, end)}${text.slice(end + 1)}`;
  }
  return text
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .trim();
}

/** The comma-separated selectors of a rule's prelude, split outside parentheses and brackets. */
function splitSelectorList(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < prelude.length; index += 1) {
    const character = prelude[index];
    if (character === '(' || character === '[') depth += 1;
    else if (character === ')' || character === ']') depth -= 1;
    else if (character === ',' && depth === 0) {
      parts.push(prelude.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(prelude.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/** True when a selector targets a Cinder class or a Cinder data attribute. */
export function targetsCinder(selector: string): boolean {
  return /\.cinder-[a-z]|\[data-cinder/.test(selector);
}

/** The Cinder-targeting selectors of one file's style text, normalized and in order, once each. */
export function bridgesOf(styleText: string): string[] {
  const found = new Set<string>();
  for (const prelude of selectorsOf(styleText))
    for (const selector of splitSelectorList(prelude)) {
      const normalized = normalizeSelector(selector);
      if (targetsCinder(normalized)) found.add(normalized);
    }
  return [...found];
}

/**
 * The `:global(...)` selectors that name no Cinder class or attribute: they reach into the DOM of a
 * component the page renders (an element type, a class the page passed in) without a `.cinder-`
 * token, so the check cannot tell a Cinder element from the page's own child. They are counted and
 * listed by `--list-reach-ins`, and held to a ceiling in the budget file so the count cannot grow.
 */
export function reachInsOf(styleText: string): string[] {
  const found = new Set<string>();
  for (const prelude of selectorsOf(styleText))
    for (const selector of splitSelectorList(prelude)) {
      const normalized = normalizeSelector(selector);
      if (selector.includes(':global(') && !targetsCinder(normalized))
        found.add(normalized);
    }
  return [...found];
}

/** The style text of a file: a Svelte component's `<style>` blocks, or a stylesheet whole. */
export function styleTextOf(path: string, source: string): string {
  if (path.endsWith('.css')) return source;
  return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1])
    .join('\n');
}

const sourceRoots = ['packages/components/src', 'applications/temporal-ui/src'];
const skippedDirectories = new Set([
  'node_modules',
  'build',
  'dist',
  '.svelte-kit',
]);

function* styleFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skippedDirectories.has(entry.name))
        yield* styleFiles(join(directory, entry.name));
    } else if (/\.(svelte|css)$/.test(entry.name))
      yield join(directory, entry.name);
  }
}

export type Bridge = { file: string; selector: string };

/** Every `:global` reach-in with no Cinder token, in the same files the bridges are read from. */
export function findReachIns(
  repositoryRoot: string,
  budgetedStylesheet: string,
): Bridge[] {
  const reachIns: Bridge[] = [];
  for (const sourceRoot of sourceRoots)
    for (const path of styleFiles(join(repositoryRoot, sourceRoot))) {
      if (path === budgetedStylesheet) continue;
      for (const selector of reachInsOf(
        styleTextOf(path, readFileSync(path, 'utf8')),
      ))
        reachIns.push({ file: relative(repositoryRoot, path), selector });
    }
  return reachIns;
}

/** Every bridge in the kit and the application, except the budgeted override stylesheet. */
export function findBridges(
  repositoryRoot: string,
  budgetedStylesheet: string,
): Bridge[] {
  const bridges: Bridge[] = [];
  for (const sourceRoot of sourceRoots)
    for (const path of styleFiles(join(repositoryRoot, sourceRoot))) {
      if (path === budgetedStylesheet) continue;
      for (const selector of bridgesOf(
        styleTextOf(path, readFileSync(path, 'utf8')),
      ))
        bridges.push({ file: relative(repositoryRoot, path), selector });
    }
  return bridges.sort(
    (a, b) =>
      a.file.localeCompare(b.file) || a.selector.localeCompare(b.selector),
  );
}

/**
 * What `cinder-changes.md` lists: a heading `### <file>` followed by bullets that open with the
 * selector in backticks, each citing a COR issue or a `gap:key` that the same document defines as
 * `[gap:key]`. Returns the listing and the problems with its shape.
 */
export function listedBridges(markdown: string): {
  listed: (Bridge & { citation: string })[];
  problems: string[];
} {
  const section = markdown.split(/^## Listed bridges$/m)[1]?.split(/^## /m)[0];
  if (section === undefined)
    return {
      listed: [],
      problems: ['cinder-changes.md has no "## Listed bridges" section'],
    };
  const defined = new Set(
    [...markdown.matchAll(/\[gap:([a-z0-9-]+)\]/g)].map((match) => match[1]),
  );
  const listed: (Bridge & { citation: string })[] = [];
  const problems: string[] = [];
  let file = '';
  for (const line of section.split('\n')) {
    const heading = /^### (.+)$/.exec(line);
    if (heading !== null) {
      file = (heading[1] ?? '').trim();
      continue;
    }
    const entry = /^- `([^`]+)`(.*)$/.exec(line);
    if (entry === null) continue;
    const selector = entry[1] ?? '';
    const rest = entry[2] ?? '';
    const gaps = [...rest.matchAll(/\bgap:([a-z0-9-]+)/g)].map(
      (match) => match[1] ?? '',
    );
    const issues = [...rest.matchAll(/\bCOR-\d+\b/g)].map((match) => match[0]);
    if (gaps.length === 0 && issues.length === 0) {
      problems.push(
        `${file}: the listing of \`${selector}\` names neither a COR issue nor a gap:key`,
      );
      continue;
    }
    for (const gap of gaps)
      if (!defined.has(gap))
        problems.push(
          `${file}: the listing of \`${selector}\` cites gap:${gap}, which no [gap:${gap}] entry defines`,
        );
    const citation = [...issues, ...gaps.map((gap) => `gap:${gap}`)].join(' ');
    listed.push({ file, selector, citation });
  }
  return { listed, problems };
}

/** The bridges found that are not listed, and the listings that match no bridge. */
export function checkBridges(
  found: Bridge[],
  markdown: string,
): { problems: string[]; listedCount: number } {
  const { listed, problems } = listedBridges(markdown);
  const key = (bridge: Bridge) => `${bridge.file}\u0000${bridge.selector}`;
  const listedKeys = new Set(listed.map(key));
  const foundKeys = new Set(found.map(key));
  for (const bridge of found)
    if (!listedKeys.has(key(bridge)))
      problems.push(
        `${bridge.file}: \`${bridge.selector}\` restyles a Cinder class and is not listed in documentation/temporal-ui/cinder-changes.md (list it against a COR issue or a recorded gap, or count it against the budget)`,
      );
  for (const bridge of listed)
    if (!foundKeys.has(key(bridge)))
      problems.push(
        `${bridge.file}: the listed bridge \`${bridge.selector}\` matches no rule; remove its listing`,
      );
  return { problems, listedCount: listed.length };
}

/**
 * A ratchet on a count of restyles: it fails when there are more than the ceiling allows, and when
 * there are fewer, so a retired bridge lowers the ceiling and the number can only go down.
 */
export function checkCeiling(
  found: number,
  ceiling: number,
  what: string,
): string[] {
  if (found > ceiling)
    return [
      `${found} ${what} exceed the ceiling of ${ceiling} in cinder-overrides.budget.json (retire one, or have the owner raise the ceiling)`,
    ];
  if (found < ceiling)
    return [
      `${found} ${what} are under the ceiling of ${ceiling}: lower the ceiling in cinder-overrides.budget.json to ${found}`,
    ];
  return [];
}

export function checkOverrides(css: string, budget: number): string[] {
  const { rules, outsideLayer } = inspectOverrides(css);
  const problems: string[] = [];
  if (outsideLayer > 0)
    problems.push(`${outsideLayer} rule(s) sit outside @layer app.overrides`);
  if (rules > budget)
    problems.push(`${rules} override rules exceed the budget of ${budget}`);
  return problems;
}

if (import.meta.main) {
  const argument = (name: string, fallback: string) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? fallback : (process.argv[index + 1] ?? fallback);
  };
  const stylesheet = argument(
    '--stylesheet',
    join(shell, 'cinder-overrides.css'),
  );
  const css = readFileSync(stylesheet, 'utf8');
  const budgetFile = JSON.parse(
    readFileSync(
      argument('--budget', join(shell, 'cinder-overrides.budget.json')),
      'utf8',
    ),
  ) as { value: number; bridges: number; reachIns: number };
  const budget = budgetFile.value;
  const found = findBridges(root, stylesheet);
  const reachIns = findReachIns(root, stylesheet);
  if (process.argv.includes('--list-reach-ins')) {
    for (const reachIn of reachIns)
      console.log(`${reachIn.file}: \`${reachIn.selector}\``);
    console.log(`\n${reachIns.length} reach-in(s)`);
    process.exit(0);
  }
  if (process.argv.includes('--list')) {
    let file = '';
    for (const bridge of found) {
      if (bridge.file !== file) {
        file = bridge.file;
        console.log(`\n### ${file}`);
      }
      console.log(`- \`${bridge.selector}\``);
    }
    console.log(`\n${found.length} bridge(s)`);
    process.exit(0);
  }
  const problems = checkOverrides(css, budget);
  const documentation = readFileSync(
    argument(
      '--documentation',
      join(root, 'documentation/temporal-ui/cinder-changes.md'),
    ),
    'utf8',
  );
  const bridges = checkBridges(found, documentation);
  problems.push(...bridges.problems);
  problems.push(
    ...checkCeiling(found.length, budgetFile.bridges, 'listed bridges'),
    ...checkCeiling(
      reachIns.length,
      budgetFile.reachIns,
      ':global reach-ins that name no Cinder class',
    ),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log(
      `Cinder overrides are within budget (${inspectOverrides(css).rules} of ${budget}) and all ${bridges.listedCount} listed bridges match the rules found (ceiling ${budgetFile.bridges}). ${reachIns.length} further :global reach-ins name no Cinder class, held to a ceiling of ${budgetFile.reachIns} (--list-reach-ins).`,
    );
  process.exit(problems.length === 0 ? 0 : 1);
}

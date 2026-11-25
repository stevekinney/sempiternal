// A plan review is a drawer beside the list, never a form expanded inside a table row. This fails
// when a page source places `PlanReview`, or a component that renders one, inside a `Table`,
// `Table.Row`, `Table.Cell` (or any other `Table.*` part, `FitTable`, or a plain `table`, `tr`,
// `td` or `th`), whether the review is written inside it, rendered there through a snippet, or
// handed to the table as a prop such as `review={...}`.
//
// Usage: node tooling/check-ui-review-placement.ts [directory...]
//        (defaults to packages/components/src/pages)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = join(import.meta.dirname, '..');

const tablePart =
  /^(?:Table(?:\.\w+)?|FitTable|table|thead|tbody|tfoot|tr|td|th)$/;
const voidElements = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

type Frame = { kind: 'tag'; name: string } | { kind: 'snippet'; name: string };

type Event =
  | { type: 'open'; name: string; attributes: string; line: number }
  | { type: 'close'; name: string }
  | { type: 'selfclosing'; name: string; attributes: string; line: number }
  | { type: 'snippet-open'; name: string; line: number }
  | { type: 'snippet-close' }
  | { type: 'render'; name: string; line: number };

/** Walks a Svelte template and reports its tags, snippets and snippet renders in source order. */
function events(source: string): Event[] {
  const found: Event[] = [];
  let index = 0;
  const lineAt = (position: number) =>
    source.slice(0, position).split('\n').length;
  while (index < source.length) {
    const rest = source.slice(index);
    const block = /^<(script|style)\b[^>]*>[\s\S]*?<\/\1>/.exec(rest);
    if (block) {
      index += block[0].length;
      continue;
    }
    if (rest.startsWith('<!--')) {
      const end = source.indexOf('-->', index);
      index = end < 0 ? source.length : end + 3;
      continue;
    }
    const snippet = /^\{#snippet\s+([A-Za-z_$][\w$]*)/.exec(rest);
    if (snippet) {
      found.push({
        type: 'snippet-open',
        name: snippet[1] ?? '',
        line: lineAt(index),
      });
      index += snippet[0].length;
      continue;
    }
    if (rest.startsWith('{/snippet}')) {
      found.push({ type: 'snippet-close' });
      index += '{/snippet}'.length;
      continue;
    }
    const render = /^\{@render\s+([A-Za-z_$][\w$]*)/.exec(rest);
    if (render) {
      found.push({
        type: 'render',
        name: render[1] ?? '',
        line: lineAt(index),
      });
      index += render[0].length;
      continue;
    }
    const closing = /^<\/([A-Za-z][\w.]*)\s*>/.exec(rest);
    if (closing) {
      found.push({ type: 'close', name: closing[1] ?? '' });
      index += closing[0].length;
      continue;
    }
    const opening = /^<([A-Za-z][\w.]*)/.exec(rest);
    if (opening) {
      const name = opening[1] ?? '';
      const start = index;
      let cursor = index + opening[0].length;
      let depth = 0;
      let quote = '';
      for (; cursor < source.length; cursor += 1) {
        const character = source[cursor];
        if (quote !== '') {
          if (character === quote) quote = '';
        } else if (depth === 0 && (character === '"' || character === "'")) {
          quote = character;
        } else if (character === '{') depth += 1;
        else if (character === '}') depth -= 1;
        else if (character === '>' && depth === 0) break;
      }
      const attributes = source.slice(start + opening[0].length, cursor);
      const selfClosing =
        attributes.trimEnd().endsWith('/') || voidElements.has(name);
      found.push({
        type: selfClosing ? 'selfclosing' : 'open',
        name,
        attributes,
        line: lineAt(start),
      });
      index = cursor + 1;
      continue;
    }
    index += 1;
  }
  return found;
}

/**
 * Every place in one source where a review sits inside a table. `reviewTags` names the components
 * that render a plan review in this file (`PlanReview` and anything imported from a file that
 * renders one).
 */
export function findPlacementProblems(
  source: string,
  reviewTags: ReadonlySet<string>,
): { line: number; message: string }[] {
  const all = events(source);
  // A snippet whose body renders a review is a review snippet.
  const reviewSnippets = new Set<string>();
  const open: string[] = [];
  for (const event of all) {
    if (event.type === 'snippet-open') open.push(event.name);
    else if (event.type === 'snippet-close') open.pop();
    else if (
      (event.type === 'open' || event.type === 'selfclosing') &&
      reviewTags.has(event.name)
    )
      for (const name of open) reviewSnippets.add(name);
  }

  const problems: { line: number; message: string }[] = [];
  const stack: Frame[] = [];
  const insideTable = () =>
    stack.some((frame) => frame.kind === 'tag' && tablePart.test(frame.name));
  const mentionsReviewSnippet = (attributes: string) =>
    [...reviewSnippets].some((name) =>
      new RegExp(`(?:=\\s*\\{\\s*${name}\\b|\\{\\s*${name}\\s*\\})`).test(
        attributes,
      ),
    );
  for (const event of all) {
    if (event.type === 'snippet-open')
      stack.push({ kind: 'snippet', name: event.name });
    else if (event.type === 'snippet-close') {
      for (let at = stack.length - 1; at >= 0; at -= 1)
        if (stack[at]?.kind === 'snippet') {
          stack.length = at;
          break;
        }
    } else if (event.type === 'close') {
      for (let at = stack.length - 1; at >= 0; at -= 1) {
        const frame = stack[at];
        if (frame?.kind === 'tag' && frame.name === event.name) {
          stack.length = at;
          break;
        }
      }
    } else if (event.type === 'render') {
      if (reviewSnippets.has(event.name) && insideTable())
        problems.push({
          line: event.line,
          message: `the review snippet ${event.name} is rendered inside a table`,
        });
    } else {
      if (reviewTags.has(event.name) && insideTable())
        problems.push({
          line: event.line,
          message: `${event.name} is placed inside a table`,
        });
      if (tablePart.test(event.name) && mentionsReviewSnippet(event.attributes))
        problems.push({
          line: event.line,
          message: `a review is handed to ${event.name} as a prop`,
        });
      if (event.type === 'open') stack.push({ kind: 'tag', name: event.name });
    }
  }
  return problems;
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

/**
 * Local names a source gives the default imports of the shared `plan-review.svelte` and of the
 * review component files already found.
 */
export function reviewTagsIn(
  source: string,
  filePath: string,
  reviewFiles: ReadonlySet<string>,
): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(
    /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+\.svelte)(?:\.js)?['"]/g,
  )) {
    const specifier = match[2] ?? '';
    const target = resolve(dirname(filePath), specifier);
    if (
      reviewFiles.has(target) ||
      /(?:^|\/)plan-review\.svelte$/.test(specifier)
    )
      names.add(match[1] ?? '');
  }
  return names;
}

/** Checks every page source under the directories; returns one line per problem. */
export function checkPlacement(directories: string[]): string[] {
  const files = directories.flatMap((directory) => [...svelteFiles(directory)]);
  const sources = new Map(
    files.map((file) => [file, readFileSync(file, 'utf8')]),
  );
  // The shared review component, wherever the page sources import it from, and every file that
  // renders one.
  const reviewFiles = new Set<string>();
  let grown = true;
  while (grown) {
    grown = false;
    for (const [file, source] of sources) {
      if (reviewFiles.has(file)) continue;
      // Only a file that renders what it imports counts as a review component.
      const tags = reviewTagsIn(source, file, reviewFiles);
      if ([...tags].some((tag) => new RegExp(`<${tag}\\b`).test(source))) {
        reviewFiles.add(file);
        grown = true;
      }
    }
  }
  const problems: string[] = [];
  for (const [file, source] of sources) {
    const tags = reviewTagsIn(source, file, reviewFiles);
    if (tags.size === 0) continue;
    for (const problem of findPlacementProblems(source, tags))
      problems.push(
        `${relative(root, file)}:${problem.line}: ${problem.message}`,
      );
  }
  return problems;
}

if (import.meta.main) {
  const given = process.argv.slice(2);
  const directories = (
    given.length > 0 ? given : [join(root, 'packages/components/src/pages')]
  ).filter((directory) =>
    statSync(directory, { throwIfNoEntry: false })?.isDirectory(),
  );
  const problems = checkPlacement(directories);
  for (const problem of problems) console.error(problem);
  if (problems.length === 0) console.log('No plan review sits inside a table.');
  else
    console.error(
      'A review opens beside the list in a drawer (PlanReview), never inside a Table, Table.Row or Table.Cell.',
    );
  process.exit(problems.length === 0 ? 0 : 1);
}

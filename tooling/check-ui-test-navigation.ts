// Browser tests must navigate through `applications/temporal-ui/tests/support/navigation.ts`, which
// waits for the app to hydrate. A test that calls `page.goto` or `page.reload` directly can use a
// control before it has a handler, and then fails only some of the time.
//
// The same holds for scrolling. Cinder sets `scroll-behavior: smooth` on the document, so
// `window.scrollTo(...)` glides and a layout measured meanwhile sees the sticky header over
// content that is still moving. A spec scrolls through `tests/support/scroll.ts`, which jumps and
// waits for the position to hold still.
//
// Usage: node tooling/check-ui-test-navigation.ts [directory...]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const helper = join(
  root,
  'applications/temporal-ui/tests/support/navigation.ts',
);
const scrollHelper = join(
  root,
  'applications/temporal-ui/tests/support/scroll.ts',
);

export function findDirectNavigation(source: string): string[] {
  return [...source.matchAll(/\bpage\.(goto|reload)\(/g)].map(
    (match) => `page.${match[1]}`,
  );
}

/** A document scroll that glides under Cinder's `scroll-behavior: smooth`. */
export function findSmoothScroll(source: string): string[] {
  return [
    ...[...source.matchAll(/\bwindow\.scrollTo\(/g)].map(
      () => 'window.scrollTo',
    ),
    ...[...source.matchAll(/\.scrollIntoView\(([^)]*)\)/g)]
      .filter((match) => !/behavior:\s*'instant'/.test(match[1] ?? ''))
      .map(() => 'scrollIntoView without behavior: instant'),
  ];
}

function* testFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* testFiles(path);
    else if (entry.name.endsWith('.ts')) yield path;
  }
}

if (import.meta.main) {
  const directories =
    process.argv.slice(2).length > 0
      ? process.argv.slice(2)
      : [join(root, 'applications/temporal-ui/tests')];
  let failures = 0;
  for (const directory of directories) {
    if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory())
      continue;
    for (const file of testFiles(directory)) {
      if (file === helper) continue;
      if (file !== scrollHelper) {
        for (const call of findSmoothScroll(readFileSync(file, 'utf8'))) {
          console.error(
            `${relative(root, file)}: ${call} glides under the document's smooth scrolling and is measured mid-scroll; use scrollPage from tests/support/scroll.ts`,
          );
          failures += 1;
        }
      }
      for (const call of findDirectNavigation(readFileSync(file, 'utf8'))) {
        console.error(
          `${relative(root, file)}: ${call} skips the hydration wait; use visit or reload from tests/support/navigation.ts`,
        );
        failures += 1;
      }
    }
  }
  if (failures === 0)
    console.log(
      'Every browser test navigates through the hydration helpers and scrolls through the settling helper.',
    );
  process.exit(failures === 0 ? 0 : 1);
}

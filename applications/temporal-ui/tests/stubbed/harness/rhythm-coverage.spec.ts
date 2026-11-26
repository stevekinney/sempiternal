import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// A route cannot be measured for touch targets without being measured for its rhythm: the helper
// that defines the first calls the second, and no spec calls the second on its own. A route that
// registers through `defineTouchTargetChecks` directly (clusters, Nexus endpoints, the standalone
// pages) therefore gets every rule, not only the routes that go through `defineVisualChecks`.
const testsRoot = fileURLToPath(new URL('../..', import.meta.url));
const sources = (directory: string): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory()
      ? sources(path)
      : path.endsWith('.ts')
        ? [path]
        : [];
  });

test('[harness] every route that is measured for touch is measured for its page rhythm', () => {
  const touch = readFileSync(
    join(testsRoot, 'support', 'touch-targets.ts'),
    'utf8',
  );
  expect(touch).toMatch(
    /definePageRhythmChecks\(\{ routeId, path, fixture, ready \}\)/,
  );
  const direct = sources(testsRoot)
    .filter((path) => !path.includes(`${join('support', 'page-rhythm.ts')}`))
    .filter((path) => !path.includes(join('support', 'touch-targets.ts')))
    .filter((path) => !path.includes('harness'))
    .filter((path) =>
      readFileSync(path, 'utf8').includes('definePageRhythmChecks('),
    )
    .map((path) => relative(testsRoot, path));
  expect(
    direct,
    'a spec registers its rhythm checks on its own, so it can drift from its touch checks',
  ).toEqual([]);
});

test('[harness] every spec that registers a route reaches the rhythm checks through one helper', () => {
  const registering = sources(testsRoot)
    .filter((path) => !path.includes('support'))
    .filter((path) => {
      const text = readFileSync(path, 'utf8');
      return (
        text.includes('defineTouchTargetChecks(') ||
        text.includes('defineVisualChecks(')
      );
    });
  expect(registering.length).toBeGreaterThan(10);
  const visual = readFileSync(
    join(testsRoot, 'support', 'define-visual-checks.ts'),
    'utf8',
  );
  expect(visual).toContain('defineTouchTargetChecks({');
});

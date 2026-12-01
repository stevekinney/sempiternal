// The prototype's sample data, example-only controls and hash links must not reach shipped code.
// This scans `.ts` and `.svelte` files in the kit and the application (tests excluded) and fails on
// exact patterns. The bare words are matched only in URL-parameter position, so prose such as
// "form sources" never matches, and `default` or `local`, which are real namespace and profile
// names, are never banned.
//
// Usage: node tooling/check-ui-residue.ts [directory...]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const parameterNames = 'scenario|outcome|policy|source|receipts|bundle|pollers';

export const residuePatterns: { name: string; pattern: RegExp }[] = [
  // The prototype's example data is `sampleRuns` and the like. The task queue diagnosis contract names
  // its own field `sampleIntervalMs`, which is a key the gateway defines and not example data.
  { name: 'sample identifier', pattern: /\bsample(?!IntervalMs\b)[A-Z]\w*/ },
  // SvelteKit requests a page's data at `<path>/__data.json`, which the server hooks name.
  { name: 'prototype data file', pattern: /(?<!__)data\.json/ },
  { name: 'route notes', pattern: /route-notes/ },
  // Placeholder markup is drawn hidden and measures the loaded page; its words carry no domain meaning.
  {
    name: 'domain sample word',
    pattern: /\b(?:chargeCard|reserveStock|Card declined)\b/,
  },
  { name: 'hash deep link builder', pattern: /\bdeepLink\(/ },
  { name: 'uncaptured run', pattern: /\bUncapturedRun\b/ },
  { name: 'chain workflow id', pattern: /\bchainWorkflowId\b/ },
  { name: 'run choices', pattern: /\brunChoices\b/ },
  // The prototype's constant is a value; the server's own `resetRunId` field is named as a key (`resetRunId:`).
  { name: 'reset run id', pattern: /\bresetRunId\b(?!\s*:)/ },
  { name: 'location hash', pattern: /\blocation\.hash\b/ },
  { name: 'host policy', pattern: /\bhostPolicy\b/ },
  { name: 'design notes literal', pattern: /(["'`])design-notes\1/ },
  {
    name: 'example or scenario control label',
    pattern: /\blabel=(["'])(?:Example|Scenario)\b[^"']*\1/,
  },
  { name: 'description ending in Example.', pattern: /\bExample\.(?=["'`])/ },
  {
    name: 'sample-only parameter read',
    pattern: new RegExp(
      `(?:searchParams\\.get|search\\.get|readSearch)\\(\\s*(["'])(?:${parameterNames})\\1`,
    ),
  },
  {
    name: 'sample-only parameter set',
    pattern: new RegExp(
      `setSearch\\(\\s*\\{[^}]*\\b(?:${parameterNames})\\s*:`,
    ),
  },
  {
    name: 'sample-only query string',
    pattern: new RegExp(`[?&](?:${parameterNames})=`),
  },
  {
    name: 'sample-only route parameter',
    pattern: new RegExp(`\\.parameters\\.(?:${parameterNames})\\b`),
  },
];

export function findResidue(source: string): string[] {
  return residuePatterns
    .filter(({ pattern }) => pattern.test(source))
    .map(({ name }) => name);
}

function* sourceFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (
        ['node_modules', 'generated', 'dist', '.svelte-kit', 'build'].includes(
          entry.name,
        )
      )
        continue;
      yield* sourceFiles(path);
    } else if (
      /\.(ts|svelte)$/.test(entry.name) &&
      !/\.(test|spec)\.ts$/.test(entry.name)
    ) {
      yield path;
    }
  }
}

if (import.meta.main) {
  const directories =
    process.argv.slice(2).length > 0
      ? process.argv.slice(2)
      : [
          join(root, 'packages/components/src'),
          join(root, 'applications/temporal-ui/src'),
        ];
  let failures = 0;
  for (const directory of directories) {
    if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory())
      continue;
    for (const file of sourceFiles(directory)) {
      for (const name of findResidue(readFileSync(file, 'utf8'))) {
        console.error(`${relative(root, file)}: prototype residue (${name})`);
        failures += 1;
      }
    }
  }
  if (failures === 0) console.log('No prototype residue found.');
  process.exit(failures === 0 ? 0 : 1);
}

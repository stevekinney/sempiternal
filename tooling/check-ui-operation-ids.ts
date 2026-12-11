// A mistaken operation id is caught when it is written. Every string literal under the kit and the
// application whose first dotted segment is the first segment of a catalog id must be a real id, from
// the union of the operator catalog (the source the reference generator uses) and the application
// manifest operation. Source may not reference an operation the scope file marks excluded.
//
// Usage: node tooling/check-ui-operation-ids.ts [directory...]

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');

/** The ids of every operation the catalog and the application manifest define. */
export async function loadOperationIds(): Promise<Set<string>> {
  const catalog =
    (await import('../packages/sempiternal-cli/dist/operator-catalog.js')) as {
      operatorCatalog(): Promise<
        { contract?: { descriptor: { id: string } } }[]
      >;
    };
  const web = (await import('../packages/sempiternal-web/dist/index.js')) as {
    applicationManifestOperation: { descriptor: { id: string } };
  };
  const ids = new Set<string>();
  for (const entry of await catalog.operatorCatalog())
    if (entry.contract) ids.add(entry.contract.descriptor.id);
  ids.add(web.applicationManifestOperation.descriptor.id);
  return ids;
}

const literal = /(["'`])([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+)\1/g;
const fileExtensions = new Set([
  'ts',
  'js',
  'svelte',
  'css',
  'json',
  'md',
  'html',
  'png',
  'svg',
  'cjs',
  'mjs',
]);

export function findOperationIdProblems(
  source: string,
  ids: ReadonlySet<string>,
  excluded: ReadonlySet<string>,
): string[] {
  const families = new Set([...ids].map((id) => id.split('.')[0]));
  const problems: string[] = [];
  for (const match of source.matchAll(literal)) {
    const value = match[2] ?? '';
    const segments = value.split('.');
    if (!families.has(segments[0]) || fileExtensions.has(segments.at(-1) ?? ''))
      continue;
    if (!ids.has(value))
      problems.push(`${value} is not a gateway operation id`);
    else if (excluded.has(value))
      problems.push(
        `${value} is excluded from the UI scope and may not be referenced`,
      );
  }
  return problems;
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
  const ids = await loadOperationIds();
  const excluded = new Set(
    (
      JSON.parse(
        readFileSync(
          join(root, 'packages/components/excluded-commands.json'),
          'utf8',
        ),
      ) as { commands: { id: string }[] }
    ).commands.map((command) => command.id),
  );
  const directories =
    process.argv.slice(2).length > 0
      ? process.argv.slice(2)
      : [
          join(root, 'packages/components/src'),
          join(root, 'applications/temporal-ui/src'),
        ];
  let failures = 0;
  for (const directory of directories) {
    for (const file of sourceFiles(directory)) {
      for (const problem of findOperationIdProblems(
        readFileSync(file, 'utf8'),
        ids,
        excluded,
      )) {
        console.error(`${relative(root, file)}: ${problem}`);
        failures += 1;
      }
    }
  }
  if (failures === 0)
    console.log(
      `Every operation id in the UI source is one of ${ids.size} known ids.`,
    );
  process.exit(failures === 0 ? 0 : 1);
}

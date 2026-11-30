// Cinder's generated files (token CSS, the token registry, `.metadata/` and `.types/`) are
// gitignored, and Vite, svelte-check and Vitest all read them. A `link:` to Cinder's source
// installs nothing from Cinder's own package, so nothing generates them. This script makes sure
// they exist and are not older than Cinder's entry point, by running Cinder's own `metadata` and
// `types` scripts with Bun. Needing Bun is a deliberate exception to the Node and pnpm toolchain,
// limited to the phase where Cinder is linked from local source, and it goes away when the
// dependency is pinned to a published version (the published package ships these files).
//
// Usage: node tooling/ensure-cinder-generated.ts [--cinder <directory>] [--check]

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const defaultCinderDirectory =
  '/Users/stevekinney/Developer/corvidae/components/cinder';

/** Outputs of Cinder's `tokens:seed` script, relative to the Cinder directory. */
export const tokenOutputs = [
  'src/styles/tokens-base.css',
  'src/styles/token-utilities.css',
  'src/tokens/registry.generated.json',
  'src/tokens/registry.generated.ts',
  // Cinder's `src/index.ts` imports these (lines 1532 to 1544 at corvidae 7ff35e8574), so a missing one fails every build.
  'src/tokens/index.json',
  'src/tokens/resolved/light.json',
  'src/tokens/resolved/dark.json',
  'src/tokens/resolved/light-reduced-motion.json',
  'src/tokens/resolved/dark-reduced-motion.json',
];

/** The directories, relative to the Cinder directory, whose `.json` files the token CSS is generated from. */
export const tokenSourceDirectories = [
  'src/tokens/sets',
  'src/tokens/themes',
  'src/tokens/modes',
];

/** Every `.json` file under the token source directories. */
function tokenSources(cinderDirectory: string): string[] {
  const found: string[] = [];
  const walk = (directory: string) => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.json')) found.push(path);
    }
  };
  for (const directory of tokenSourceDirectories)
    walk(join(cinderDirectory, directory));
  return found;
}

/** Outputs of the component artifact step of `metadata`. */
export const metadataOutputs = ['.metadata/components.json'];

/** Outputs of the `types` script. */
export const typeOutputs = ['.types/src/index.d.ts'];

export type CinderScript = 'install' | 'tokens:seed' | 'metadata' | 'types';
export type Staleness = { script: CinderScript; reason: string };

/**
 * The package a Cinder tsconfig extends, when it extends one by name and that name does not
 * resolve from Cinder's `node_modules`. Vite's transform reads the nearest tsconfig of every Cinder
 * source file it compiles, so an `extends` that cannot be resolved fails the whole application
 * build with `Tsconfig not found`. Cinder's workspace links are made by its own install, and they
 * go stale when corvidae moves a workspace package (as it did when `internal/typescript` became
 * `configuration/typescript`), leaving a dangling symlink that `existsSync` reports as missing.
 */
export function unresolvedTsconfigExtends(
  cinderDirectory: string,
): string | undefined {
  for (const name of ['tsconfig.json', 'tsconfig.browser.json']) {
    const path = join(cinderDirectory, name);
    if (!existsSync(path)) continue;
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      extends?: string | string[];
    };
    for (const specifier of [parsed.extends ?? []].flat()) {
      if (specifier.startsWith('.') || specifier.startsWith('/')) continue;
      if (!existsSync(join(cinderDirectory, 'node_modules', specifier)))
        return specifier;
    }
  }
  return undefined;
}

/**
 * Which scripts need to run, and why. An empty array means everything is present and fresh. The
 * narrowest script that produces the missing output is chosen: `metadata` runs `tokens:seed` first
 * and then regenerates every component artifact, which takes minutes.
 */
export function staleOutputs(cinderDirectory: string): Staleness[] {
  const stale: Staleness[] = [];
  const unresolved = unresolvedTsconfigExtends(cinderDirectory);
  if (unresolved !== undefined) {
    stale.push({
      script: 'install',
      reason: `tsconfig extends ${unresolved}, which does not resolve from Cinder's node_modules (its workspace links are stale)`,
    });
  }
  const entry = join(cinderDirectory, 'src/index.ts');
  const entryTime = existsSync(entry) ? statSync(entry).mtimeMs : 0;
  const missingMetadata = metadataOutputs.find(
    (path) => !existsSync(join(cinderDirectory, path)),
  );
  const missingTokens = tokenOutputs.find(
    (path) => !existsSync(join(cinderDirectory, path)),
  );
  if (missingMetadata !== undefined) {
    stale.push({ script: 'metadata', reason: `${missingMetadata} is missing` });
  } else if (missingTokens !== undefined) {
    stale.push({
      script: 'tokens:seed',
      reason: `${missingTokens} is missing`,
    });
  }
  if (missingMetadata === undefined && missingTokens === undefined) {
    // A token change (a canvas colour, say) edits a source file and nothing else, so the existence of
    // the generated CSS says nothing about whether it carries the change.
    const oldestToken = Math.min(
      ...tokenOutputs.map(
        (path) => statSync(join(cinderDirectory, path)).mtimeMs,
      ),
    );
    const newer = tokenSources(cinderDirectory).find(
      (path) => statSync(path).mtimeMs > oldestToken,
    );
    if (newer !== undefined) {
      stale.push({
        script: 'tokens:seed',
        reason: `${newer.slice(cinderDirectory.length + 1)} is newer than the generated token CSS`,
      });
    }
  }
  const missingTypes = typeOutputs.find(
    (path) => !existsSync(join(cinderDirectory, path)),
  );
  if (missingTypes !== undefined) {
    stale.push({ script: 'types', reason: `${missingTypes} is missing` });
  } else {
    const oldest = Math.min(
      ...typeOutputs.map(
        (path) => statSync(join(cinderDirectory, path)).mtimeMs,
      ),
    );
    if (entryTime > oldest) {
      stale.push({
        script: 'types',
        reason: 'src/index.ts is newer than .types/src/index.d.ts',
      });
    }
  }
  return stale;
}

/** Runs the stale scripts and returns the exit code (zero when nothing needed regenerating). */
export function ensureCinderGenerated(
  cinderDirectory: string,
  run: (script: string, directory: string) => number = runBun,
): number {
  if (!existsSync(cinderDirectory)) {
    console.error(
      `Cinder is not at ${cinderDirectory}. Check out corvidae there, or pass --cinder <directory>. ` +
        'The workspace links Cinder from local source until it is pinned to a published version.',
    );
    return 1;
  }
  for (const { script, reason } of staleOutputs(cinderDirectory)) {
    console.error(
      `Cinder generated files are stale (${reason}); running ${script === 'install' ? 'bun install --frozen-lockfile' : `bun run ${script}`}.`,
    );
    const code = run(script, cinderDirectory);
    if (code !== 0) {
      console.error(
        `${script === 'install' ? 'bun install' : `bun run ${script}`} failed with exit code ${code} in ${cinderDirectory}.`,
      );
      return code;
    }
  }
  return 0;
}

function runBun(script: string, directory: string): number {
  const result = spawnSync(
    'bun',
    script === 'install' ? ['install', '--frozen-lockfile'] : ['run', script],
    {
      cwd: directory,
      stdio: 'inherit',
    },
  );
  if (result.error !== undefined) {
    console.error(
      `Could not start Bun (${result.error.message}). Install Bun, which Cinder's generators need while Cinder is linked from local source.`,
    );
    return 1;
  }
  return result.status ?? 1;
}

if (import.meta.main) {
  const flag = process.argv.indexOf('--cinder');
  const directory = resolve(
    flag === -1 ? defaultCinderDirectory : (process.argv[flag + 1] ?? ''),
  );
  if (process.argv.includes('--check')) {
    const stale = existsSync(directory)
      ? staleOutputs(directory)
      : [{ script: 'metadata', reason: 'Cinder is missing' }];
    for (const item of stale) console.error(`${item.script}: ${item.reason}`);
    if (stale.length > 0)
      console.error(
        'Cinder generated files are missing or stale. Run `pnpm run cinder:prepare` once from the repository root; package scripts only check, so a build never rewrites the Cinder checkout.',
      );
    process.exit(stale.length === 0 ? 0 : 1);
  }
  process.exit(ensureCinderGenerated(directory));
}

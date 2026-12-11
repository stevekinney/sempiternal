// Several scripts read the built output of the workspace packages instead of their source: the
// operation-id check and the reference generator import `packages/sempiternal-cli/dist` and
// `packages/sempiternal-web/dist`, the single-runtime check builds the application against the
// components and `temporal-svelte` output, and the tooling tests import the same files. A clean
// checkout has no `dist` folder, so `pnpm check:ui`, `pnpm reference:check` or `pnpm test:unit` run
// first on a cold tree failed with ERR_MODULE_NOT_FOUND for `packages/sempiternal-web/dist/index.js`.
// This script makes sure those outputs exist and runs the root `build` (which prepares Cinder
// first) when one is missing. It never rebuilds a present output: rebuilding costs minutes, and
// the package builds swap a new `dist` into place (see `build-in-place.ts`) rather than needing
// one here.
//
// Usage: node tooling/ensure-built.ts [--check]

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

/** The build outputs the tooling scripts and tests import, relative to the repository root. */
export const requiredBuildOutputs = [
  'packages/sempiternal-web/dist/index.js',
  'packages/sempiternal-web/dist/testing-server.js',
  'packages/sempiternal-cli/dist/operator-catalog.js',
  'packages/sempiternal-cli/dist/operator-host.js',
  // `check-single-svelte.ts` builds the application, which imports both packages' built output.
  'packages/temporal-svelte/dist/index.js',
  'packages/components/dist/index.js',
];

export function missingBuildOutputs(
  directory: string,
  outputs: string[] = requiredBuildOutputs,
): string[] {
  return outputs.filter((output) => !existsSync(join(directory, output)));
}

export type BuildRunner = () => number;

const buildClosure: BuildRunner = () =>
  spawnSync('pnpm', ['run', 'build'], { cwd: root, stdio: 'inherit' }).status ??
  1;

/** Builds when an output is missing. Returns the outputs that were missing before it ran. */
export function ensureBuilt(
  directory: string,
  run: BuildRunner = buildClosure,
  outputs: string[] = requiredBuildOutputs,
): string[] {
  const missing = missingBuildOutputs(directory, outputs);
  if (missing.length === 0) return missing;
  console.error(`Building the workspace: ${missing.join(', ')} is missing.`);
  if (run() !== 0) throw new Error('The workspace build failed.');
  const stillMissing = missingBuildOutputs(directory, outputs);
  if (stillMissing.length > 0)
    throw new Error(
      `The build ran but did not produce ${stillMissing.join(', ')}.`,
    );
  return missing;
}

if (import.meta.main) {
  if (process.argv.includes('--check')) {
    const missing = missingBuildOutputs(root);
    if (missing.length > 0) {
      console.error(`Missing build outputs: ${missing.join(', ')}`);
      process.exit(1);
    }
  } else {
    try {
      ensureBuilt(root);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
  }
}

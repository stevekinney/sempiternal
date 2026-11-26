// Builds a package's output without ever leaving the output folder missing.
//
// The package builds used to remove `dist` and then compile into it. A compile takes seconds,
// and anything importing `dist` in that window failed: the dev server showed "Failed to resolve
// import temporal-web", and a parallel test run hit ERR_MODULE_NOT_FOUND. This script runs the
// build into a staging folder beside the output (same depth, so the relative source paths in
// source maps and declaration maps stay right after the move; ignored by git), and swaps it into
// place only when the build succeeds. The swap is two renames, so
// the output folder is absent for microseconds instead of seconds, and a failed build leaves the
// previous output untouched.
//
// Usage, from a package folder:
//   node ../../tooling/build-in-place.ts dist -- tsc -p tsconfig.build.json --outDir {output}
// `{output}` in the command is replaced with the staging folder.

import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function buildInPlace(
  outputFolder: string,
  command: readonly string[],
  run: (command: readonly string[]) => number = runCommand,
): number {
  const target = resolve(outputFolder);
  const staging = resolve(`.build-in-place-${process.pid}-next`);
  const previous = resolve(`.build-in-place-${process.pid}-previous`);
  rmSync(staging, { recursive: true, force: true });
  rmSync(previous, { recursive: true, force: true });

  const status = run(
    command.map((part) => part.replaceAll('{output}', staging)),
  );
  if (status !== 0 || !existsSync(staging)) {
    rmSync(staging, { recursive: true, force: true });
    return status === 0 ? 1 : status;
  }

  // A rename onto a non-empty folder fails, so the old output moves aside first.
  if (existsSync(target)) renameSync(target, previous);
  renameSync(staging, target);
  rmSync(previous, { recursive: true, force: true });
  return 0;
}

function runCommand(command: readonly string[]): number {
  const [executable, ...parameters] = command;
  if (!executable) return 1;
  const result = spawnSync(executable, parameters, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return result.status ?? 1;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [outputFolder, separator, ...command] = process.argv.slice(2);
  if (!outputFolder || separator !== '--' || command.length === 0) {
    console.error(
      'Usage: build-in-place.ts <output folder> -- <command using {output}>',
    );
    process.exit(2);
  }
  process.exit(buildInPlace(outputFolder, command));
}

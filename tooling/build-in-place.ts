// Builds a package's output without ever leaving the output folder missing.
//
// The package builds used to remove `dist` and then compile into it. A compile takes seconds,
// and anything importing `dist` in that window failed: the dev server showed "Failed to resolve
// import sempiternal-web", and a parallel test run hit ERR_MODULE_NOT_FOUND. This script runs the
// build into a staging folder beside the output (same depth, so the relative source paths in
// source maps and declaration maps stay right after the move; ignored by git), and swaps it into
// place only when the build succeeds. The swap is two renames, so
// the output folder is absent for microseconds instead of seconds, and a failed build leaves the
// previous output untouched.
//
// Usage, from a package folder:
//   node ../../tooling/build-in-place.ts dist -- tsc -p tsconfig.build.json --outDir {output}
// `{output}` in the command is replaced with the staging folder.
//
// The command also gets a working folder of its own in `BUILD_IN_PLACE_WORK`, removed afterwards.
// A tool that keeps scratch files in a fixed folder can read it to keep a build apart from anything
// else using that folder: svelte-package clears `.svelte-kit/__package__` as it goes, and the dev
// server's kit watcher packages into the same folder, so a build beside a running dev server used to
// race it (ENOTEMPTY). `packages/components/svelte.config.ts` points svelte-package at this folder.

import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const workEnvironmentVariable = 'BUILD_IN_PLACE_WORK';

export function buildInPlace(
  outputFolder: string,
  command: readonly string[],
  run: (
    command: readonly string[],
    environment: Readonly<Record<string, string>>,
  ) => number = runCommand,
): number {
  const target = resolve(outputFolder);
  const staging = resolve(`.build-in-place-${process.pid}-next`);
  const previous = resolve(`.build-in-place-${process.pid}-previous`);
  const work = resolve(`.build-in-place-${process.pid}-work`);
  rmSync(staging, { recursive: true, force: true });
  rmSync(previous, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });

  let status: number;
  try {
    status = run(
      command.map((part) => part.replaceAll('{output}', staging)),
      { [workEnvironmentVariable]: work },
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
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

function runCommand(
  command: readonly string[],
  environment: Readonly<Record<string, string>>,
): number {
  const [executable, ...parameters] = command;
  if (!executable) return 1;
  const result = spawnSync(executable, parameters, {
    env: { ...process.env, ...environment },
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

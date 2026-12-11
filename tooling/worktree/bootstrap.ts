// Make a new checkout usable: confirm it is this repository and install its locked dependencies.
// Worktrunk's `pre-start` hook (`.config/wt.toml`) runs it, so `wt switch --create` returns an
// installed checkout. A worktree Claude Code or Codex created runs the same install first.
//
// Usage: node tooling/worktree/bootstrap.ts [<checkout>]
//
// It is finite and repeatable: it starts no server (`tooling/worktree/dev.ts start` does that on
// request), copies nothing from another checkout, and a second run only re-checks the install.
// Exit codes: 0 ready, 1 not this repository or the install failed, 2 invalid usage.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The root manifest's name, which says a directory is a checkout of this repository. */
export const manifestName = 'sempiternal-workspace';
/** The install a checkout needs before anything else runs in it. */
export const installCommand = ['pnpm', 'install', '--frozen-lockfile'] as const;

/** Why `checkout` is not a checkout of this repository, or `undefined`. */
export function manifestProblem(checkout: string): string | undefined {
  const path = join(checkout, 'package.json');
  let name: unknown;
  try {
    name = (JSON.parse(readFileSync(path, 'utf8')) as { name?: unknown } | null)
      ?.name;
  } catch (error) {
    return `could not read ${path}: ${error instanceof Error ? error.message : String(error)}`;
  }
  return name === manifestName
    ? undefined
    : `${path} names ${JSON.stringify(name)}, not "${manifestName}"`;
}

/**
 * A warning when the running Node.js is not the one `.node-version` pins. The install passes on
 * another version, so nothing else says the checkout's scripts are running on the wrong one.
 */
export function nodeVersionWarning(
  checkout: string,
  running: string = process.versions.node,
): string | undefined {
  let pinned: string;
  try {
    pinned = readFileSync(join(checkout, '.node-version'), 'utf8').trim();
  } catch {
    return undefined;
  }
  return pinned === '' || pinned === running
    ? undefined
    : `This is Node.js ${running}; .node-version pins ${pinned}.`;
}

if (import.meta.main) {
  const [target, ...rest] = process.argv.slice(2);
  if (rest.length > 0 || target?.startsWith('--') === true) {
    process.stderr.write(
      'Usage: node tooling/worktree/bootstrap.ts [<checkout>]\n',
    );
    process.exitCode = 2;
  } else {
    const checkout = resolve(target ?? process.cwd());
    const problem = manifestProblem(checkout);
    if (problem !== undefined) {
      process.stderr.write(`Not bootstrapping: ${problem}.\n`);
      process.exitCode = 1;
    } else {
      const warning = nodeVersionWarning(checkout);
      if (warning !== undefined) process.stderr.write(`${warning}\n`);
      const [program, ...args] = installCommand;
      const install = spawnSync(program, args, {
        cwd: checkout,
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      if (install.error !== undefined)
        process.stderr.write(
          `Could not run ${program}: ${install.error.message}\n`,
        );
      process.exitCode = install.status ?? 1;
    }
  }
}

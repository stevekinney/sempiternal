// Runs the Temporal UI application's dev server with the kit kept current. The application
// resolves `@temporal-toolkit/components` from `packages/components/dist`, so a kit source change
// the server cannot see leaves it serving a stale kit (and failing on anything the old build
// lacked). This builds the kit once, then repackages it on every source change beside `vite dev`,
// and stops both when either exits.
//
// Usage: node tooling/dev-temporal-ui.ts [vite dev arguments...]
//        (run from applications/temporal-ui, normally through `pnpm --filter temporal-ui run dev`)

import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const application = join(root, 'applications/temporal-ui');
const kitDirectory = join(root, 'packages/components');
// The binaries are started directly, not through `pnpm exec`, so stopping this script stops them:
// a signal sent to a package manager wrapper does not reach the process it started.
const packager = join(kitDirectory, 'node_modules/.bin/svelte-package');
const vite = join(application, 'node_modules/.bin/vite');

const first = spawnSync(packager, ['-i', 'src'], {
  cwd: kitDirectory,
  stdio: 'inherit',
});
if (first.status !== 0) process.exit(first.status ?? 1);

const children = [
  spawn(packager, ['-i', 'src', '--watch'], {
    cwd: kitDirectory,
    stdio: 'inherit',
  }),
  spawn(vite, ['dev', ...process.argv.slice(2)], {
    cwd: application,
    stdio: 'inherit',
  }),
];

let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const child of children)
  child.on('exit', (code) => stop(code === null ? 1 : code));
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => stop(0));

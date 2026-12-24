import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const workspace = fileURLToPath(new URL('../', import.meta.url));
export const operatorEntry = fileURLToPath(
  new URL('../packages/cli/dist/operator-cli.js', import.meta.url),
);
export const mcpEntry = fileURLToPath(
  new URL('../packages/mcp/dist/cli.js', import.meta.url),
);
const ownedDirectory = join(workspace, '.toolkit');
const execute = promisify(execFile);
let build: Promise<string> | undefined;

/** Build the embedded Temporal server once for the current launcher process. */
export function toolkitExecutable() {
  return (build ??= (async () => {
    mkdirSync(ownedDirectory, { recursive: true });
    const directory = mkdtempSync(join(ownedDirectory, 'server-build-'));
    process.once('exit', () =>
      rmSync(directory, { recursive: true, force: true }),
    );
    const executable = join(
      directory,
      process.platform === 'win32' ? 'temporal-server.exe' : 'temporal-server',
    );
    try {
      await execute('go', ['build', '-buildvcs=false', '-o', executable, '.'], {
        cwd: join(workspace, 'cli'),
      });
    } catch (error) {
      const diagnostics =
        error instanceof Error && 'stderr' in error ? error.stderr : '';
      throw new Error(
        `Could not build the toolkit Temporal server. ${diagnostics}`,
        { cause: error },
      );
    }
    return executable;
  })());
}

/**
 * Signal every running member of `members` and their descendants, and return once
 * they have all ended. Descendants found on the way are added to `members`, so one
 * whose parent exits first is still waited for.
 */
async function stopProcesses(members: Set<number>, signal: NodeJS.Signals) {
  const signaled = new Set<number>();
  for (;;) {
    const { stdout } = await execute('ps', ['-A', '-o', 'pid=,ppid=,stat=']);
    const running = new Map<number, number>();
    for (const line of stdout.trim().split('\n')) {
      const [pid, parent, state = ''] = line.trim().split(/\s+/);
      // A zombie has ended and only waits to be collected.
      if (!state.startsWith('Z')) running.set(Number(pid), Number(parent));
    }
    for (const member of members)
      for (const [pid, parent] of running)
        if (parent === member) members.add(pid);
    const left = [...members].filter((member) => running.has(member));
    if (left.length === 0) return;
    for (const pid of left) {
      if (signaled.has(pid)) continue;
      signaled.add(pid);
      try {
        process.kill(pid, signal);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }
    await setTimeout(100);
  }
}

/**
 * Run a shell command with one built server in `TEMPORAL_NATIVE_EXECUTABLE`, so
 * no test spends its time limit on the build. The build is removed when this
 * process exits, so an interrupt stops everything the command started and waits
 * for it to end.
 */
async function runWithExecutable(command: string) {
  const executable =
    process.env.TEMPORAL_NATIVE_EXECUTABLE ?? (await toolkitExecutable());
  // The trap makes the shell wait for its running command before it exits, so an
  // interrupt to the whole process group leaves the process tree intact to wait on.
  const child = spawn(`trap 'exit 1' INT TERM\n${command}`, {
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, TEMPORAL_NATIVE_EXECUTABLE: executable },
  });
  const members = new Set(child.pid === undefined ? [] : [child.pid]);
  const stops: Promise<void>[] = [];
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => stops.push(stopProcesses(members, signal)));
  const [code] = await once(child, 'exit');
  await Promise.all(stops);
  return (code as number | null) ?? 1;
}

if (import.meta.main && process.argv[2] === 'run-with-executable') {
  process.exitCode = await runWithExecutable(process.argv.slice(3).join(' '));
} else if (import.meta.main) {
  const { runOperatorHost } =
    await import('../packages/cli/dist/operator-host.js');
  const dataDirectory = join(ownedDirectory, 'development');
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  process.exitCode = await runOperatorHost(
    [
      'start',
      ...process.argv.slice(2),
      '--native-executable',
      await toolkitExecutable(),
    ],
    {
      database: join(dataDirectory, 'temporal.sqlite'),
      namespaces: ['default', 'toolkit-development'],
    },
  );
}

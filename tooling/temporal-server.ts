import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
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
 * Run a shell command with one built server in `TEMPORAL_NATIVE_EXECUTABLE`, so
 * no test spends its time limit on the build. The build is removed when this
 * process exits, so no interrupt may remove it while the command can still use it.
 */
async function runWithExecutable(command: string) {
  const executable =
    process.env.TEMPORAL_NATIVE_EXECUTABLE ?? (await toolkitExecutable());
  const child = spawn(command, {
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, TEMPORAL_NATIVE_EXECUTABLE: executable },
  });
  // A signal to this process alone leaves the command running, so keep waiting.
  // A signal to the process group reaches the command without any forwarding.
  const wait = () => console.error('Interrupted. Waiting for the command.');
  process.on('SIGINT', wait);
  process.on('SIGTERM', wait);
  const [code, signal] = await once(child, 'exit');
  // What a killed command started may still be stopping. Ending by the same
  // signal skips the exit handler, which leaves the build in place for it.
  if (signal) {
    process.removeListener(signal as NodeJS.Signals, wait);
    process.kill(process.pid, signal as NodeJS.Signals);
  }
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

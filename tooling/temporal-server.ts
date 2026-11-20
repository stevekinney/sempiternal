import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const ownedDirectory = join(workspace, '.toolkit');
const execute = promisify(execFile);
let build: Promise<string> | undefined;

/** Build the toolkit CLI once for the current launcher process. */
export function toolkitExecutable() {
  return (build ??= (async () => {
    mkdirSync(ownedDirectory, { recursive: true });
    const directory = mkdtempSync(join(ownedDirectory, 'server-build-'));
    process.once('exit', () =>
      rmSync(directory, { recursive: true, force: true }),
    );
    const executable = join(
      directory,
      process.platform === 'win32' ? 'temporal.exe' : 'temporal',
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

async function startDevelopmentServer() {
  const args = process.argv.slice(2);
  if (args.some((argument) => argument !== '--ui')) {
    throw new Error('Usage: pnpm dev:temporal [--ui]');
  }
  const port = process.env.TOOLKIT_TEMPORAL_PORT ?? '7233';
  const ui = args.includes('--ui');
  const uiPort = Number(port) + 1000;
  const dataDirectory = join(ownedDirectory, 'development');
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const executable = await toolkitExecutable();
  const child = spawn(
    executable,
    [
      'server',
      'start',
      '--shutdown-on-stdin-close',
      '--port',
      port,
      '--namespace',
      'default',
      '--namespace',
      'toolkit-development',
      '--database',
      join(dataDirectory, 'temporal.sqlite'),
      ...(ui
        ? ['--ui-port', String(uiPort > 65535 ? Number(port) - 1000 : uiPort)]
        : []),
    ],
    { cwd: workspace, stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const stop = () => child.stdin.end();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    process.exitCode = await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code ?? 1));
    });
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (import.meta.main) await startDevelopmentServer();

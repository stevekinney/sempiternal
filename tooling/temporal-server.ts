import { environmentalist } from '@lostgradient/environmentalist';
import { z } from 'zod';
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const workspace = fileURLToPath(new URL('../', import.meta.url));
export const operatorEntry = fileURLToPath(
  new URL('../packages/temporal-cli/dist/operator-cli.js', import.meta.url),
);
export const mcpEntry = fileURLToPath(
  new URL('../packages/temporal-mcp/dist/cli.js', import.meta.url),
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

/** Resolve the developer-facing launcher options before starting the native host. */
export function resolveDevelopmentConfiguration(
  argv = process.argv.slice(2),
  env?: Record<string, string>,
  cwd = process.cwd(),
) {
  // Keep the launcher's existing CLI syntax checks. Environmentalist resolves values across sources.
  parseArgs({
    args: argv,
    options: {
      port: { type: 'string' },
      ui: { type: 'boolean' },
      'persistence-config': { type: 'string' },
      'codec-key-file': { type: 'string' },
      'codec-module': { type: 'string' },
      'codec-port': { type: 'string' },
      'ui-codec-endpoint': { type: 'string' },
    },
  });
  return environmentalist({
    name: 'temporal-toolkit',
    envPrefix: 'TOOLKIT_TEMPORAL',
    argv,
    env,
    cwd,
    schema: z.object({
      port: z.number().int().min(0).max(65535).default(7233),
      ui: z.boolean().default(false),
      persistenceConfig: z.string().min(1).optional(),
      codecKeyFile: z.string().min(1).optional(),
      codecModule: z.string().min(1).optional(),
      codecPort: z.number().int().min(0).max(65535).optional(),
      uiCodecEndpoint: z.string().min(1).optional(),
    }),
  });
}

async function startDevelopmentServer() {
  const options = await resolveDevelopmentConfiguration();
  const uiPort = options.port + 1000;
  const dataDirectory = join(ownedDirectory, 'development');
  if (!options.persistenceConfig)
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });

  const executable = await toolkitExecutable();
  const child = spawn(
    process.execPath,
    [
      operatorEntry,
      'server',
      'start',
      '--native-executable',
      executable,
      '--shutdown-on-stdin-close',
      '--port',
      String(options.port),
      '--namespace',
      'default',
      '--namespace',
      'toolkit-development',
      ...(options.persistenceConfig
        ? ['--persistence-config', options.persistenceConfig]
        : ['--database', join(dataDirectory, 'temporal.sqlite')]),
      ...(options.ui
        ? ['--ui-port', String(uiPort > 65535 ? options.port - 1000 : uiPort)]
        : []),
      ...(options.codecKeyFile
        ? ['--codec-key-file', options.codecKeyFile]
        : []),
      ...(options.codecModule ? ['--codec-module', options.codecModule] : []),
      ...(options.codecPort === undefined
        ? []
        : ['--codec-port', String(options.codecPort)]),
      ...(options.uiCodecEndpoint
        ? ['--ui-codec-endpoint', options.uiCodecEndpoint]
        : []),
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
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

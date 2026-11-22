import { environmentalist } from '@lostgradient/environmentalist';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
    name: 'temporal',
    envPrefix: 'TOOLKIT_TEMPORAL',
    argv,
    env,
    cwd,
    sources: [
      'flags',
      'search-params',
      'env',
      'dotenv',
      {
        id: 'project-config',
        kind: 'typed',
        async load({ cwd }) {
          const location = join(cwd, 'temporal.config.yaml');
          const source = await readFile(location, 'utf8').catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (source === undefined) return;

          let configuration: unknown;
          try {
            configuration = parse(source, { merge: true });
          } catch {
            throw new Error(`Invalid YAML in ${location}`);
          }
          const result = z
            .record(z.string(), z.unknown())
            .safeParse(configuration ?? {});
          if (!result.success)
            throw new Error(`Expected a mapping in ${location}`);
          const { persistence, ...settings } = result.data;
          if (
            persistence !== undefined &&
            !z.record(z.string(), z.unknown()).safeParse(persistence).success
          )
            throw new Error(
              `Expected persistence to be a mapping in ${location}`,
            );
          return {
            location,
            values: {
              ...settings,
              // Environmentalist folds configuration keys. Temporal owns the spelling of this section.
              ...(persistence === undefined
                ? {}
                : { persistence: stringify({ persistence }) }),
            },
          };
        },
      },
      'package-json',
      'user-dotfile',
      'xdg-config',
      'home-config',
      'defaults',
    ],
    schema: z.object({
      port: z.number().int().min(0).max(65535).default(7233),
      ui: z.boolean().default(false),
      persistenceConfig: z.string().min(1).optional(),
      persistence: z.string().optional(),
      codecKeyFile: z.string().min(1).optional(),
      codecModule: z.string().min(1).optional(),
      codecPort: z.number().int().min(0).max(65535).optional(),
      uiCodecEndpoint: z.string().min(1).optional(),
    }),
  });
}

export async function startDevelopmentServer(executable?: string) {
  const options = await resolveDevelopmentConfiguration();
  const dataDirectory = join(ownedDirectory, 'development');
  executable ??= await toolkitExecutable();
  let temporaryDirectory: string | undefined;
  try {
    let persistenceConfig = options.persistenceConfig;
    if (!persistenceConfig && options.persistence !== undefined) {
      temporaryDirectory = mkdtempSync(join(tmpdir(), 'temporal-persistence-'));
      persistenceConfig = join(temporaryDirectory, 'persistence.yaml');
      writeFileSync(persistenceConfig, options.persistence, { mode: 0o600 });
    }
    if (!persistenceConfig)
      mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    process.exitCode = await runDevelopmentServer(
      executable,
      options,
      dataDirectory,
      persistenceConfig,
    );
  } finally {
    if (temporaryDirectory)
      rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

async function runDevelopmentServer(
  executable: string,
  options: Awaited<ReturnType<typeof resolveDevelopmentConfiguration>>,
  dataDirectory: string,
  persistenceConfig: string | undefined,
) {
  const uiPort = options.port + 1000;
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
      ...(persistenceConfig
        ? ['--persistence-config', persistenceConfig]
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
    return await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code ?? 1));
    });
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (import.meta.main) await startDevelopmentServer();

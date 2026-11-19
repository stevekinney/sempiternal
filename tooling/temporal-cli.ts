import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import toolchain from './toolchain.json' with { type: 'json' };

const workspace = fileURLToPath(new URL('../', import.meta.url));
const ownedDirectory = join(workspace, '.toolkit');

function verifyVersion(executable: string) {
  const output = execFileSync(executable, ['--version'], { encoding: 'utf8' });
  if (
    !output.includes(
      `version ${toolchain.temporalCli} (Server ${toolchain.temporalServer},`,
    )
  ) {
    throw new Error(`Unexpected Temporal CLI version: ${output.trim()}`);
  }
}

/** Install and return the repository-owned, checksum-pinned Temporal CLI. */
export async function temporalExecutable() {
  const architecture = process.arch === 'x64' ? 'amd64' : process.arch;
  const target = `${process.platform}_${architecture}`;
  const expected = Object.entries(toolchain.cliSha256).find(
    ([key]) => key === target,
  )?.[1];
  if (!expected)
    throw new Error(`No pinned Temporal CLI archive for ${target}`);
  const installDirectory = join(
    ownedDirectory,
    'cli',
    toolchain.temporalCli,
    target,
  );
  const executable = join(installDirectory, 'temporal');
  const archiveName = `temporal_cli_${toolchain.temporalCli}_${target}.tar.gz`;
  const fingerprint = await readFile(
    join(installDirectory, 'archive.sha256'),
    'utf8',
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (fingerprint === expected) {
    verifyVersion(executable);
    return executable;
  }
  const downloadRoot = join(ownedDirectory, 'cli');
  await mkdir(downloadRoot, { recursive: true });
  const temporaryDirectory = await mkdtemp(join(downloadRoot, 'download-'));
  try {
    const response = await fetch(
      `https://github.com/temporalio/cli/releases/download/v${toolchain.temporalCli}/${archiveName}`,
      { signal: AbortSignal.timeout(60_000) },
    );
    if (!response.ok)
      throw new Error(`Temporal CLI download returned HTTP ${response.status}`);
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(archive).digest('hex') !== expected) {
      throw new Error(`Temporal CLI archive checksum mismatch for ${target}`);
    }
    const archivePath = join(temporaryDirectory, archiveName);
    await writeFile(archivePath, archive, { mode: 0o600 });
    execFileSync('tar', [
      '-xzf',
      archivePath,
      '-C',
      temporaryDirectory,
      'temporal',
    ]);
    const downloaded = join(temporaryDirectory, 'temporal');
    await chmod(downloaded, 0o755);
    verifyVersion(downloaded);
    await mkdir(installDirectory, { recursive: true });
    await rename(downloaded, executable);
    await writeFile(join(installDirectory, 'archive.sha256'), expected);
    return executable;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

/** Isolate CLI profile selection within an owned fixture process. */
export async function isolateTemporalCli() {
  const configurationDirectory = join(ownedDirectory, 'configuration');
  await mkdir(configurationDirectory, { recursive: true, mode: 0o700 });
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('TEMPORAL_')) delete process.env[name];
  }
  process.env.XDG_CONFIG_HOME = configurationDirectory;
  // The CLI on macOS can otherwise find the user's default configuration.
  const configurationFile = join(configurationDirectory, 'temporal.toml');
  await writeFile(configurationFile, '', { flag: 'a', mode: 0o600 });
  return ['--config-file', configurationFile];
}

async function startDevelopmentServer() {
  const port = process.env.TOOLKIT_TEMPORAL_PORT ?? '7233';
  const ui = process.argv.includes('--ui');
  const dataDirectory = join(ownedDirectory, 'development');
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const executable = await temporalExecutable();
  const configuration = await isolateTemporalCli();
  const child = spawn(
    executable,
    [
      ...configuration,
      'server',
      'start-dev',
      '--ip',
      '127.0.0.1',
      '--port',
      port,
      '--namespace',
      'toolkit-development',
      '--db-filename',
      join(dataDirectory, 'temporal.sqlite'),
      ...(ui ? ['--ui-ip', '127.0.0.1'] : ['--headless']),
    ],
    { cwd: workspace, stdio: 'inherit' },
  );

  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const code = await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve(code ?? (signal ? 0 : 1)));
    });
    process.exitCode = code;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

if (import.meta.main) {
  if (process.argv.includes('--start')) await startDevelopmentServer();
  else console.log(await temporalExecutable());
}

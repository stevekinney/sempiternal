// Starts the Temporal UI (the SvelteKit app built by `applications/temporal-ui`) as a child Node
// process on loopback, pointed at one Temporal frontend. The connection is handed over as a
// one-profile profiles file in a private temporary directory, so TLS, mTLS and the codec reach the
// app through the same profile resolver every other operator surface uses.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** Overrides where the built app's `index.js` is found. */
export const uiEntryVariable = 'TEMPORAL_UI_ENTRY';

/** The profile name the launched app knows its one connection by. */
export const launchedConnectionId = 'local';

export type UiConnection = {
  address: string;
  namespace?: string;
  tls?: boolean;
  tlsCaPath?: string;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  tlsServerName?: string;
  codecEndpoint?: string;
};

export type UiLaunchOptions = {
  /** Loopback port. 0 picks a free one. */
  port: number;
  connection: UiConnection;
  /** OIDC provider settings file, read by the app's `/auth/sso` routes. */
  oidcConfig?: string;
  /**
   * The `https` origin browsers reach the application at through ingress, such as
   * `https://temporal.example.com`. The application still listens on loopback; this replaces the
   * loopback `ORIGIN`, which it builds request URLs, cross-site checks and the sign-in callback from.
   */
  publicOrigin?: string;
  /** The built app's entry; defaults to `$TEMPORAL_UI_ENTRY`, then the packaged copy. */
  entry?: string;
  /** Extra environment for the child, applied last. */
  environment?: NodeJS.ProcessEnv;
  /** Receives the app's own output (its stdout lines and stderr), which is never the ready line. */
  log?: (text: string) => void;
};

export type LaunchedUi = {
  readonly url: string;
  readonly child: ChildProcess;
  /** Resolves with the child's exit code once it has exited. */
  readonly exited: Promise<number>;
  /** Asks the app to shut down and waits for the child's `exit` event. */
  close(): Promise<number>;
};

/** The packaged copy, which `prepack` places beside `dist`, and the monorepo build. */
export function defaultUiEntries(): string[] {
  return [
    fileURLToPath(new URL('../ui/index.js', import.meta.url)),
    fileURLToPath(
      new URL(
        '../../../applications/temporal-ui/build/index.js',
        import.meta.url,
      ),
    ),
  ];
}

export function resolveUiEntry(
  explicit?: string,
  environment: NodeJS.ProcessEnv = process.env,
  candidates: readonly string[] = defaultUiEntries(),
): string {
  const chosen = explicit ?? environment[uiEntryVariable];
  if (chosen !== undefined) {
    if (!existsSync(chosen))
      throw new Error(
        `The Temporal UI entry ${chosen} (from ${explicit === undefined ? uiEntryVariable : 'the launcher'}) does not exist. Build the app with \`pnpm --filter temporal-ui run build\` or point ${uiEntryVariable} at its build/index.js.`,
      );
    return chosen;
  }
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined)
    throw new Error(
      `The Temporal UI is not built: expected ${candidates[0]}. Reinstall the package, or set ${uiEntryVariable} to the built app's index.js.`,
    );
  return found;
}

async function freeLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string')
    throw new Error('Could not choose a loopback port for the Temporal UI.');
  return address.port;
}

function profileFor(connection: UiConnection) {
  const profile: Record<string, string | boolean> = {
    address: connection.address,
  };
  for (const key of [
    'namespace',
    'tls',
    'tlsCaPath',
    'tlsCertPath',
    'tlsKeyPath',
    'tlsServerName',
    'codecEndpoint',
  ] as const) {
    const value = connection[key];
    // The app resolves a file path against the profile's directory, which is a temporary one, so a
    // path the caller gave relative to where they ran the command is made absolute here.
    if (value !== undefined)
      profile[key] =
        typeof value === 'string' && /^tls(Ca|Cert|Key)Path$/.test(key)
          ? resolve(value)
          : value;
  }
  return { profiles: { [launchedConnectionId]: profile } };
}

/** The environment the app reads: where it listens, its public origin, and its one connection. */
export function uiEnvironment(
  port: number,
  profilesFile: string,
  oidcConfig?: string,
  publicOrigin?: string,
): NodeJS.ProcessEnv {
  return {
    HOST: '127.0.0.1',
    PORT: String(port),
    ORIGIN: publicOrigin ?? `http://127.0.0.1:${port}`,
    TEMPORAL_UI_PROFILES_FILE: profilesFile,
    TEMPORAL_UI_STDIN_LIFETIME: '1',
    ...(oidcConfig === undefined
      ? {}
      : { TEMPORAL_UI_OIDC_CONFIG: oidcConfig }),
  };
}

export async function launchUi(options: UiLaunchOptions): Promise<LaunchedUi> {
  const entry = resolveUiEntry(options.entry);
  const port = options.port === 0 ? await freeLoopbackPort() : options.port;
  const directory = await mkdtemp(join(tmpdir(), 'temporal-ui-'));
  const removeDirectory = () => rm(directory, { recursive: true, force: true });
  let child: ChildProcess;
  try {
    const profilesFile = join(directory, 'profiles.json');
    await writeFile(
      profilesFile,
      JSON.stringify(profileFor(options.connection)),
      { mode: 0o600 },
    );
    const { TEMPORAL_UI_PROFILES_FILE: _profiles, ...inherited } = process.env;
    child = spawn(process.execPath, [entry], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...inherited,
        ...uiEnvironment(
          port,
          profilesFile,
          options.oidcConfig,
          options.publicOrigin,
        ),
        ...options.environment,
      },
    });
  } catch (error) {
    await removeDirectory();
    throw error;
  }
  // The app ends itself when this pipe closes, so it cannot outlive a parent that is killed.
  child.stdin?.on('error', () => undefined);
  // A signal death is a failure: adapter-node ends itself with code 0 when asked to stop.
  const exited = new Promise<number>((resolve) => {
    child.once('exit', (code) => resolve(code ?? 1));
  }).finally(removeDirectory);
  const errored = new Promise<never>((_, reject) => {
    child.once('error', reject);
  });

  let diagnostics = '';
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    diagnostics = (diagnostics + chunk).slice(-8192);
    options.log?.(chunk);
  });
  const lines = createInterface({ input: child.stdout! });
  const listening = new Promise<string>((resolve) => {
    lines.on('line', (line) => {
      const match = /^Listening on (http:\/\/127\.0\.0\.1:\d+)\/?$/.exec(line);
      if (match) resolve(match[1]!);
      else options.log?.(line + '\n');
    });
  });
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGTERM');
    return exited;
  };
  try {
    const url = await Promise.race([
      listening,
      errored,
      exited.then((code) => {
        throw new Error(
          `The Temporal UI exited with code ${code} before it was listening.${diagnostics ? `\n${diagnostics.trimEnd()}` : ''}`,
        );
      }),
    ]);
    return { url, child, exited, close };
  } catch (error) {
    await close();
    throw error;
  }
}

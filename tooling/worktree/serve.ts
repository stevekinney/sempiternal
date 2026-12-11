// The one process a development task is: it runs a service's build steps, starts the server
// directly, records the address the server bound, and stops the server when it is told to stop.
//
// Usage: node tooling/worktree/serve.ts <temporal|temporal-ui|playground>
//        (normally added to Pueue by `node tooling/worktree/dev.ts start`)
//
// It exists because of how a task is stopped. `pueue kill --signal SIGTERM` reaches the task's own
// process only, and a package manager does not pass a signal on to what it started, so a task that
// was `pnpm run dev` would leave its server listening. This process is the task (the Pueue command
// is `exec node …`), receives the signal itself, and forwards it to the server it spawned.
//
// The record it writes, `.toolkit/worktree/<service>.json` with `{ service, pid, address,
// startedAt }`, is how `dev.ts` knows which server is this checkout's: it never infers one from a
// port number. Temporal's address is taken from the ready line the server prints; a Vite server's
// is the strict port it was started on. The record is removed when the server exits.
//
// Ports come from `tooling/worktree/ports.ts`, so a linked worktree's servers never meet another
// checkout's. Exit codes: the failed build step's or the server's own, 0 when stopped, 2 for
// invalid usage.

import { spawn, type ChildProcess } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  canonicalPath,
  checkoutPortOffset,
  developmentPort,
  developmentServices,
  type DevelopmentService,
} from './ports.ts';

/** Where a checkout keeps its development state; `.toolkit` is ignored by Git. */
const stateSegments = ['.toolkit', 'worktree'] as const;

export type ServiceRecord = {
  service: DevelopmentService;
  /** The supervising process, which is the Pueue task's own process. */
  pid: number;
  /** `127.0.0.1:<port>` for Temporal's gRPC frontend, an `http://127.0.0.1:<port>/` URL otherwise. */
  address: string;
  startedAt: string;
};

type Step = { command: string[]; cwd: string };

export type ServicePlan = {
  /** Finite commands that must succeed before the server starts. */
  steps: Step[];
  /** Files the server reads, written after the steps. */
  files: { path: string; content: string }[];
  server: Step & { environment: Record<string, string> };
  /** The address the server is told to bind. */
  address: string;
  /** Whether the server prints a JSON ready line naming its address (Temporal does). */
  readyLine: boolean;
};

export function isDevelopmentService(
  value: string | undefined,
): value is DevelopmentService {
  return (developmentServices as readonly string[]).includes(value ?? '');
}

export function stateDirectory(root: string): string {
  return join(root, ...stateSegments);
}

export function recordPath(root: string, service: DevelopmentService): string {
  return join(stateDirectory(root), `${service}.json`);
}

const grpcAddress = /^127\.0\.0\.1:[1-9][0-9]*$/;

/** Whether `address` is one a development server binds: loopback gRPC or loopback HTTP. */
function isLoopbackAddress(address: string): boolean {
  if (grpcAddress.test(address)) return true;
  try {
    const url = new URL(address);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

/** The record for `service`, or `undefined` when there is none or it is not one a supervisor wrote. */
export function readRecord(
  root: string,
  service: DevelopmentService,
): ServiceRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(recordPath(root, service), 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Partial<Record<keyof ServiceRecord, unknown>>;
  if (
    record.service !== service ||
    typeof record.pid !== 'number' ||
    typeof record.address !== 'string' ||
    typeof record.startedAt !== 'string' ||
    !isLoopbackAddress(record.address)
  )
    return undefined;
  return {
    service,
    pid: record.pid,
    address: record.address,
    startedAt: record.startedAt,
  };
}

export function writeRecord(root: string, record: ServiceRecord): void {
  const path = recordPath(root, record.service);
  mkdirSync(dirname(path), { recursive: true });
  // Written beside the record and renamed, so a reader never sees half a file.
  const partial = `${path}.${record.pid}.partial`;
  writeFileSync(partial, `${JSON.stringify(record)}\n`);
  renameSync(partial, path);
}

/** Remove the record for `service` when `pid` wrote it; another supervisor's record is left alone. */
export function removeRecord(
  root: string,
  service: DevelopmentService,
  pid: number,
): void {
  if (readRecord(root, service)?.pid === pid)
    rmSync(recordPath(root, service), { force: true });
}

/** What `service` runs in the checkout at `root` whose port offset is `offset`. */
export function servicePlan(
  service: DevelopmentService,
  root: string,
  offset: number,
  node: string = process.execPath,
): ServicePlan {
  const port = developmentPort(service, offset);
  // A strict port: a server that cannot have its own port fails instead of taking another.
  const listen = [
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ];
  const url = `http://127.0.0.1:${port}/`;
  switch (service) {
    case 'temporal':
      return {
        steps: [
          {
            command: ['pnpm', '--filter', 'sempiternal-cli...', 'run', 'build'],
            cwd: root,
          },
        ],
        files: [],
        // The launcher builds the embedded server, then serves the checkout's own database.
        server: {
          command: [
            node,
            join(root, 'tooling/temporal-server.ts'),
            '--port',
            String(port),
          ],
          cwd: root,
          environment: {},
        },
        address: `127.0.0.1:${port}`,
        readyLine: true,
      };
    case 'temporal-ui': {
      const profiles = join(stateDirectory(root), 'temporal-ui-profiles.json');
      return {
        steps: [
          // The application imports its workspace dependencies from their builds.
          {
            command: ['pnpm', '--filter', 'temporal-ui^...', 'run', 'build'],
            cwd: root,
          },
          {
            command: [node, join(root, 'tooling/generate-ui-registry.ts')],
            cwd: root,
          },
        ],
        // The application's `local` connection is this checkout's Temporal, not whichever
        // checkout holds the default port.
        files: [
          {
            path: profiles,
            content: `${JSON.stringify({
              profiles: {
                local: {
                  address: `127.0.0.1:${developmentPort('temporal', offset)}`,
                  namespace: 'default',
                },
              },
            })}\n`,
          },
        ],
        server: {
          command: [node, join(root, 'tooling/dev-temporal-ui.ts'), ...listen],
          cwd: join(root, 'applications/temporal-ui'),
          environment: {
            TEMPORAL_UI_PROFILES_FILE: profiles,
            TEMPORAL_UI_DATA_DIRECTORY: join(
              stateDirectory(root),
              'temporal-ui-data',
            ),
          },
        },
        address: url,
        readyLine: false,
      };
    }
    case 'playground': {
      const application = join(root, 'applications/playground');
      return {
        steps: [
          {
            command: [node, join(application, 'scripts/build-wasm.ts')],
            cwd: application,
          },
        ],
        files: [],
        server: {
          command: [join(application, 'node_modules/.bin/vite'), ...listen],
          cwd: application,
          environment: {},
        },
        address: url,
        readyLine: false,
      };
    }
  }
}

/** The address in a server's ready line, when `line` is one. */
export function readyAddress(line: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const address = (value as { address?: unknown }).address;
  return typeof address === 'string' && grpcAddress.test(address)
    ? address
    : undefined;
}

function exited(child: ChildProcess): Promise<number> {
  return new Promise((resolve) => {
    child.once('error', (error) => {
      process.stderr.write(`${error.message}\n`);
      resolve(127);
    });
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

async function supervise(
  service: DevelopmentService,
  root: string,
  plan: ServicePlan,
): Promise<number> {
  let stopping = false;
  let stopCurrent: (() => void) | undefined;
  const stop = () => {
    stopping = true;
    stopCurrent?.();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  for (const step of plan.steps) {
    if (stopping) return 0;
    const [program = '', ...args] = step.command;
    // A build step may be a package manager with children of its own, so it gets its own process
    // group, and stopping signals that group: this process created it and nothing else is in it.
    const child = spawn(program, args, {
      cwd: step.cwd,
      stdio: 'inherit',
      detached: true,
    });
    stopCurrent = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // The group has already ended.
      }
    };
    const code = await exited(child);
    stopCurrent = undefined;
    if (stopping) return 0;
    if (code !== 0) return code;
  }

  for (const file of plan.files) {
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileSync(file.path, file.content);
  }
  if (stopping) return 0;

  const [program = '', ...args] = plan.server.command;
  // The server stays in this process's group, so Pueue's own kill of the task reaches it too.
  const child = spawn(program, args, {
    cwd: plan.server.cwd,
    env: { ...process.env, ...plan.server.environment },
    stdio: ['ignore', plan.readyLine ? 'pipe' : 'inherit', 'inherit'],
  });
  stopCurrent = () => child.kill('SIGTERM');
  const record = (address: string) =>
    writeRecord(root, {
      service,
      pid: process.pid,
      address,
      startedAt: new Date().toISOString(),
    });
  if (child.stdout === null) record(plan.address);
  else {
    let recorded = false;
    createInterface({ input: child.stdout }).on('line', (line) => {
      process.stdout.write(`${line}\n`);
      const address = recorded ? undefined : readyAddress(line);
      if (address === undefined) return;
      recorded = true;
      record(address);
    });
  }
  const code = await exited(child);
  removeRecord(root, service, process.pid);
  return stopping ? 0 : code;
}

if (import.meta.main) {
  const [service, ...rest] = process.argv.slice(2);
  if (!isDevelopmentService(service) || rest.length > 0) {
    process.stderr.write(
      `Usage: node tooling/worktree/serve.ts <${developmentServices.join('|')}>\n`,
    );
    process.exitCode = 2;
  } else {
    const root = canonicalPath(join(import.meta.dirname, '../..'));
    process.exitCode = await supervise(
      service,
      root,
      servicePlan(service, root, checkoutPortOffset(root)),
    );
  }
}

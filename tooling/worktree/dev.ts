// Run this checkout's development servers as Pueue tasks, so each is started on request, outlives
// the session that started it, and is stopped by its task identifier, never by a command-name
// pattern:
//
//   node tooling/worktree/dev.ts start [service…] [--wait] [--json]
//   node tooling/worktree/dev.ts status [service…] [--json]
//   node tooling/worktree/dev.ts logs [service…] [--lines <n>] [--json]
//   node tooling/worktree/dev.ts stop [service…] [--json]
//
// The services are `temporal` (the embedded Temporal server on this checkout's own database),
// `temporal-ui` (the application's Vite server, pointed at this checkout's Temporal) and
// `playground` (its Vite server). With no service named, a command covers all three.
//
// `start` adds `tooling/worktree/serve.ts <service>` to the `sempiternal-dev` group, labelled from
// the service and the checkout's canonical path. It reuses a task that is already live, refuses
// while a server it did not start is recorded for this checkout, and with `--wait` returns once
// every started server answers or its task ends. A reused task that is paused or stashed is an
// error, with or without `--wait`: nothing answers until it is resumed. It never chooses a port: the supervisor binds the
// checkout's own ports (`tooling/worktree/ports.ts`) and records the address, which `status` reads.
//
// `status` gives each service one state: `stopped`, `queued`, `paused`, `stashed`, `starting`
// (the task runs and no recorded server answers yet), `ready` (the recorded server answers),
// `failed` (the last task ended without success), `external` (a recorded server answers and no
// task of this checkout runs it) or `unavailable` (Pueue cannot be read, or more than one live
// task claims the service). `--json` prints `{ checkoutPath, observedAt, services: [{ service,
// state, taskId?, address?, reason? }] }`.
//
// `stop` ends only what this checkout's verified tasks started: SIGTERM through Pueue, which the
// supervisor forwards to its server, then Pueue's kill of the task and its children if the task
// outlives the grace period. With no live task it signals nothing: it succeeds when no recorded
// server answers, and otherwise names the server and refuses, so removing a worktree never ends a
// server someone started by hand and never needs Pueue's daemon. It refuses before it signals
// anything. `start` and `stop` hold one lock per checkout (`.toolkit/worktree/dev.lock`).
//
// Exit codes: 0 done, 1 refused or failed, 2 invalid usage.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  canonicalPath,
  developmentServices,
  type DevelopmentService,
} from './ports.ts';
import {
  defaultRunner,
  describeTask,
  isLive,
  ownedTasks,
  Pueue,
  type PueueTask,
  PueueUnavailable,
  type Runner,
  taskLabel,
} from './pueue.ts';
import {
  isDevelopmentService,
  readRecord,
  recordPath,
  type ServiceRecord,
  stateDirectory,
} from './serve.ts';

/** The Pueue group development servers run in, with no limit on parallel tasks. */
export const devGroup = 'sempiternal-dev';
/** How long `stop` lets a supervisor shut its server down before Pueue's kill. */
export const stopGraceMilliseconds = 15_000;
/** How long `start --wait` waits; a first start compiles the embedded Temporal server. */
export const startWaitMilliseconds = 10 * 60_000;
const pollMilliseconds = 500;

type DevState =
  | 'stopped'
  | 'queued'
  | 'paused'
  | 'stashed'
  | 'starting'
  | 'ready'
  | 'failed'
  | 'external'
  | 'unavailable';

export type ServiceStatus = {
  service: DevelopmentService;
  state: DevState;
  taskId?: number;
  address?: string;
  reason?: string;
};

export type DevStatus = {
  checkoutPath: string;
  observedAt: string;
  services: ServiceStatus[];
};

/** Everything `dev.ts` touches outside the checkout's own files; tests substitute a fake world. */
export type DevWorld = {
  runner: Runner;
  pueue: Pueue;
  environment: Readonly<Record<string, string | undefined>>;
  /** Whether the server at a recorded address answers. */
  answers: (address: string) => Promise<boolean>;
  isAlive: (pid: number) => boolean;
  sleep: (milliseconds: number) => Promise<void>;
  now: () => number;
  /** The process holding the lock. */
  pid: number;
  /** The Node.js executable a task runs its supervisor with. */
  node: string;
};

/** A loopback gRPC address answers when it accepts a connection; a URL when it returns a response. */
async function addressAnswers(address: string): Promise<boolean> {
  if (address.startsWith('http://')) {
    try {
      await fetch(address, {
        redirect: 'manual',
        signal: AbortSignal.timeout(2_000),
      });
      return true;
    } catch {
      return false;
    }
  }
  const [host, port] = address.split(':');
  return new Promise((resolve) => {
    const socket = createConnection({ host, port: Number(port) });
    const finish = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(2_000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

function defaultWorld(): DevWorld {
  return {
    runner: defaultRunner,
    pueue: new Pueue(defaultRunner),
    environment: process.env,
    answers: addressAnswers,
    isAlive: processAlive,
    sleep: async (milliseconds) => {
      await sleep(milliseconds);
    },
    now: Date.now,
    pid: process.pid,
    node: process.execPath,
  };
}

class DevRefusal extends Error {}
class UsageError extends Error {}

/** The canonical root of the checkout `cwd` is in. */
export function resolveCheckout(runner: Runner, cwd: string): string {
  const result = runner(
    ['git', 'rev-parse', '--path-format=absolute', '--show-toplevel'],
    { cwd },
  );
  const root = result.stdout.trim();
  if (result.code !== 0 || root === '')
    throw new DevRefusal(`${cwd} is not inside a git checkout.`);
  return canonicalPath(root);
}

/** The shell command a task runs: the supervisor replaces the shell, so signals reach it. */
export function taskCommand(node: string, service: DevelopmentService): string {
  return `exec '${node.replaceAll("'", "'\\''")}' tooling/worktree/serve.ts ${service}`;
}

type Observation = {
  service: DevelopmentService;
  label: string;
  owned: PueueTask[];
  live: PueueTask[];
  /** The recorded server, when its supervisor lives and it answers. */
  server: ServiceRecord | undefined;
};

/**
 * Read each service's tasks and recorded server. With `pueueOptional`, a Pueue that cannot be read
 * counts as no task (`stop` signals nothing then, so it never needs the daemon).
 */
async function observe(
  world: DevWorld,
  root: string,
  services: readonly DevelopmentService[],
  pueueOptional = false,
): Promise<Observation[]> {
  let tasks: PueueTask[];
  try {
    tasks = world.pueue.tasks();
  } catch (error) {
    if (!(pueueOptional && error instanceof PueueUnavailable)) throw error;
    tasks = [];
  }
  return Promise.all(
    services.map(async (service) => {
      const label = taskLabel(`dev-${service}`, root);
      const owned = ownedTasks(tasks, label, root);
      const record = readRecord(root, service);
      const server =
        record !== undefined &&
        world.isAlive(record.pid) &&
        (await world.answers(record.address))
          ? record
          : undefined;
      return {
        service,
        label,
        owned,
        live: owned.filter((task) => isLive(task.state)),
        server,
      };
    }),
  );
}

function stateOf(observation: Observation): ServiceStatus {
  const { service, live, owned, server } = observation;
  if (live.length > 1)
    return {
      service,
      state: 'unavailable',
      reason: `tasks ${live.map((task) => task.id).join(', ')} all claim ${service} in this checkout; stop them with pueue kill`,
    };
  const task = live[0];
  if (task !== undefined) {
    const base = { service, taskId: task.id };
    if (task.state === 'running')
      return server === undefined
        ? { ...base, state: 'starting' }
        : { ...base, state: 'ready', address: server.address };
    if (
      task.state === 'queued' ||
      task.state === 'paused' ||
      task.state === 'stashed'
    )
      return { ...base, state: task.state };
    return {
      ...base,
      state: 'unavailable',
      reason: `task ${task.id} is ${task.state}`,
    };
  }
  if (server !== undefined)
    return {
      service,
      state: 'external',
      address: server.address,
      reason: `process ${server.pid} serves ${service} for this checkout and no task of this checkout runs it`,
    };
  const last = owned.at(-1);
  if (last?.result !== undefined && last.result.kind !== 'success')
    return {
      service,
      state: 'failed',
      taskId: last.id,
      reason: describeTask(last),
    };
  return { service, state: 'stopped' };
}

async function statusAt(
  world: DevWorld,
  root: string,
  services: readonly DevelopmentService[],
): Promise<DevStatus> {
  const observedAt = new Date(world.now()).toISOString();
  try {
    const observations = await observe(world, root, services);
    return {
      checkoutPath: root,
      observedAt,
      services: observations.map(stateOf),
    };
  } catch (error) {
    if (!(error instanceof PueueUnavailable)) throw error;
    return {
      checkoutPath: root,
      observedAt,
      services: services.map((service) => ({
        service,
        state: 'unavailable',
        reason: error.message,
      })),
    };
  }
}

/** Each service's one state for the checkout `cwd` is in. */
export async function devStatus(
  world: DevWorld,
  cwd: string,
  services: readonly DevelopmentService[] = developmentServices,
): Promise<DevStatus> {
  return statusAt(world, resolveCheckout(world.runner, cwd), services);
}

/**
 * Hold the checkout's lock while `work` runs. The lock is a directory with its holder's pid; one
 * whose holder is gone is taken over once, and one whose holder lives refuses.
 */
async function withCheckoutLock<T>(
  world: DevWorld,
  root: string,
  work: () => Promise<T>,
): Promise<T> {
  const lock = join(stateDirectory(root), 'dev.lock');
  mkdirSync(stateDirectory(root), { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ))
        throw error;
      let holder: number | undefined;
      try {
        holder = Number.parseInt(readFileSync(join(lock, 'pid'), 'utf8'), 10);
      } catch {
        holder = undefined;
      }
      // A lock without a pid may be one being taken right now: only a dead holder is recovered.
      if (
        attempt > 0 ||
        holder === undefined ||
        Number.isNaN(holder) ||
        world.isAlive(holder)
      )
        throw new DevRefusal(
          `another start or stop holds ${lock}${holder === undefined || Number.isNaN(holder) ? '' : ` (process ${holder})`}; try again when it finishes`,
        );
      rmSync(lock, { recursive: true, force: true });
    }
  }
  try {
    writeFileSync(join(lock, 'pid'), String(world.pid));
    return await work();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/** Remove a service's finished tasks, so the list holds at most its current one. */
function removeFinished(world: DevWorld, owned: readonly PueueTask[]): void {
  for (const task of owned)
    if (!isLive(task.state)) world.pueue.remove(task.id);
}

/** Remove a record whose supervisor is gone, so a later reader does not probe a dead address. */
function clearStaleRecord(
  world: DevWorld,
  root: string,
  service: DevelopmentService,
): void {
  const record = readRecord(root, service);
  if (record !== undefined && !world.isAlive(record.pid))
    rmSync(recordPath(root, service), { force: true });
}

/** Start the named services, or report the tasks already running them. */
export async function devStart(
  world: DevWorld,
  cwd: string,
  services: readonly DevelopmentService[] = developmentServices,
  wait = false,
): Promise<DevStatus> {
  const root = resolveCheckout(world.runner, cwd);
  await withCheckoutLock(world, root, async () => {
    const observations = await observe(world, root, services);
    // Refuse before adding anything, so a refusal never leaves half the services started.
    for (const observation of observations) {
      const current = stateOf(observation);
      if (current.state === 'unavailable' || current.state === 'external')
        throw new DevRefusal(
          `Not starting ${current.service}: ${current.reason ?? current.state}.`,
        );
    }
    const missing = observations.filter(({ live }) => live.length === 0);
    if (missing.length > 0) world.pueue.ensureGroup(devGroup);
    for (const observation of missing) {
      removeFinished(world, observation.owned);
      clearStaleRecord(world, root, observation.service);
      world.pueue.addTask({
        group: devGroup,
        label: observation.label,
        workingDirectory: root,
        command: taskCommand(world.node, observation.service),
        environment: world.environment,
      });
    }
  });
  if (!wait) return statusAt(world, root, services);
  // The wait only reads, so it does not hold the lock: a stop during it is not refused.
  const deadline = world.now() + startWaitMilliseconds;
  for (;;) {
    const status = await statusAt(world, root, services);
    const pending = status.services.filter(
      ({ state }) => state === 'starting' || state === 'queued',
    );
    if (pending.length === 0) return status;
    if (world.now() >= deadline) {
      for (const service of pending)
        service.reason = `has not answered after ${startWaitMilliseconds / 1000} s`;
      return status;
    }
    await world.sleep(pollMilliseconds);
  }
}

async function waitForEnd(
  world: DevWorld,
  id: number,
  until: number,
): Promise<boolean> {
  for (;;) {
    const task = world.pueue.tasks().find((item) => item.id === id);
    if (task === undefined || !isLive(task.state)) return true;
    if (world.now() >= until) return false;
    await world.sleep(pollMilliseconds);
  }
}

/** Stop the named services; see the module comment for what it will and will not signal. */
export async function devStop(
  world: DevWorld,
  cwd: string,
  services: readonly DevelopmentService[] = developmentServices,
): Promise<DevStatus> {
  const root = resolveCheckout(world.runner, cwd);
  return withCheckoutLock(world, root, async () => {
    const observations = await observe(world, root, services, true);
    // Refuse before signalling anything.
    for (const observation of observations) {
      if (observation.live.length > 1)
        throw new DevRefusal(
          `Not stopping: ${stateOf(observation).reason ?? 'several tasks claim this checkout'}.`,
        );
      if (observation.live.length === 0 && observation.server !== undefined)
        throw new DevRefusal(
          `A ${observation.service} server this checkout's task did not start answers at ${observation.server.address} (process ${observation.server.pid}); stop it where it was started.`,
        );
    }
    const stopped: PueueTask[] = [];
    for (const { live } of observations) {
      const task = live[0];
      if (task === undefined) continue;
      stopped.push(task);
      // Only a running task has a supervisor to ask; a queued or paused one is just ended.
      if (task.state === 'running') {
        world.pueue.kill(task.id, 'SIGTERM');
        if (
          await waitForEnd(world, task.id, world.now() + stopGraceMilliseconds)
        )
          continue;
      }
      world.pueue.kill(task.id);
      await waitForEnd(world, task.id, world.now() + stopGraceMilliseconds);
    }
    // With nothing signalled, Pueue stays optional: its daemon may not be running at all.
    const after = await observe(world, root, services, stopped.length === 0);
    for (const observation of after) {
      const task = stopped.find((item) =>
        observation.owned.some((owned) => owned.id === item.id),
      );
      if (observation.live.length > 0)
        throw new DevRefusal(
          `Task ${observation.live[0]?.id} (${observation.service}) is still live after kill.`,
        );
      if (observation.server !== undefined)
        throw new DevRefusal(
          `Task ${task?.id} ended but a ${observation.service} server still answers at ${observation.server.address} (process ${observation.server.pid}).`,
        );
      removeFinished(world, observation.owned);
      clearStaleRecord(world, root, observation.service);
    }
    return {
      checkoutPath: root,
      observedAt: new Date(world.now()).toISOString(),
      services: services.map((service) => ({ service, state: 'stopped' })),
    };
  });
}

function describeStatus(status: DevStatus): string {
  return [
    status.checkoutPath,
    ...status.services.map((service) => {
      const parts = [`${service.service}: ${service.state}`];
      if (service.taskId !== undefined) parts.push(`task ${service.taskId}`);
      if (service.address !== undefined) parts.push(service.address);
      if (service.reason !== undefined) parts.push(service.reason);
      return `  ${parts.join(', ')}`;
    }),
  ].join('\n');
}

const usage = `Usage: node tooling/worktree/dev.ts <start [--wait]|status|logs [--lines <n>]|stop> [${developmentServices.join('|')}]… [--json]`;

/** Run one command; resolves with the exit code and the output to print. */
export async function runDev(
  argv: string[],
  world: DevWorld = defaultWorld(),
  cwd: string = process.cwd(),
): Promise<{ code: number; output: string }> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        wait: { type: 'boolean', default: false },
        lines: { type: 'string', default: '100' },
      },
    });
  } catch (error) {
    throw new UsageError(
      `${error instanceof Error ? error.message : String(error)}\n${usage}`,
    );
  }
  const [command, ...names] = parsed.positionals;
  const unknown = names.find((name) => !isDevelopmentService(name));
  if (command === undefined || unknown !== undefined)
    throw new UsageError(
      unknown === undefined ? usage : `Unknown service ${unknown}.\n${usage}`,
    );
  const services =
    names.length === 0
      ? developmentServices
      : developmentServices.filter((service) => names.includes(service));
  const { json, wait } = parsed.values;
  const report = (status: DevStatus, ok: boolean) => ({
    code: ok ? 0 : 1,
    output: json ? JSON.stringify(status) : describeStatus(status),
  });
  const none = (status: DevStatus, ...states: DevState[]) =>
    status.services.every(({ state }) => !states.includes(state));
  try {
    switch (command) {
      case 'status': {
        const status = await devStatus(world, cwd, services);
        return report(status, none(status, 'unavailable'));
      }
      case 'start': {
        const status = await devStart(world, cwd, services, wait);
        // A paused or stashed task was reused, not started: nothing will answer until it resumes.
        for (const service of status.services)
          if (service.state === 'paused' || service.state === 'stashed')
            service.reason = `task ${service.taskId} is ${service.state}; resume it with pueue start ${service.taskId}`;
        return report(
          status,
          none(status, 'failed', 'unavailable', 'paused', 'stashed') &&
            (!wait || none(status, 'starting', 'queued')),
        );
      }
      case 'stop':
        return report(await devStop(world, cwd, services), true);
      case 'logs': {
        const lines = Number(parsed.values.lines);
        if (!Number.isInteger(lines) || lines <= 0)
          throw new UsageError('--lines must be a positive integer.');
        const root = resolveCheckout(world.runner, cwd);
        const logs = (await observe(world, root, services)).flatMap(
          ({ service, owned }) => {
            const task = owned.at(-1);
            return task === undefined
              ? []
              : [
                  {
                    service,
                    taskId: task.id,
                    log: world.pueue.log(task.id, lines).trimEnd(),
                  },
                ];
          },
        );
        if (logs.length === 0)
          return {
            code: 1,
            output: json
              ? JSON.stringify({ ok: false, error: 'no task to read' })
              : `${root} has no ${services.join(' or ')} task to read.`,
          };
        return {
          code: 0,
          output: json
            ? JSON.stringify({ checkoutPath: root, logs })
            : logs.map(({ log }) => log).join('\n'),
        };
      }
      default:
        throw new UsageError(`Unknown command ${command}.\n${usage}`);
    }
  } catch (error) {
    if (error instanceof DevRefusal || error instanceof PueueUnavailable)
      return {
        code: 1,
        output: json
          ? JSON.stringify({ ok: false, error: error.message })
          : error.message,
      };
    throw error;
  }
}

if (import.meta.main) {
  try {
    const result = await runDev(process.argv.slice(2));
    // A refusal is an error for a person and one JSON object for a program.
    const stream =
      result.code === 0 || result.output.startsWith('{')
        ? process.stdout
        : process.stderr;
    stream.write(`${result.output}\n`);
    process.exitCode = result.code;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}

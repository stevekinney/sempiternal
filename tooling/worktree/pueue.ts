// The Pueue client the worktree scripts share: it reads `pueue status --json` defensively, finds
// the tasks a checkout owns, and adds, signals and removes them. Pueue owns the long-lived
// processes a checkout starts: its daemon outlives the session that started a task, so a later
// session can still read the task's state and log, and stop it by its identifier instead of by a
// command-name pattern.
//
// It never limits concurrency. The group is created with `parallel 0` (unlimited), because a
// group's default limit of one would queue a second checkout's server behind the first forever.
//
// A task is this checkout's only when both its label and its working directory match. The label
// is derived from the checkout's canonical path, but a label alone can be reused by hand, and a
// path alone holds every kind of task.
//
// Pueue records the environment `pueue add` runs with in its state file, and `pueue status
// --json` prints it. `addTask` therefore unsets variables whose names look like credentials, and
// nothing here keeps or prints a task's `envs`.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { canonicalPath } from './ports.ts';

export type RunnerResult = { code: number; stdout: string; stderr: string };
/** Runs one command to completion. A program that cannot be started is exit 127. */
export type Runner = (
  command: readonly string[],
  options?: { cwd?: string },
) => RunnerResult;

export const defaultRunner: Runner = (command, options) => {
  const [program = '', ...args] = command;
  const result = spawnSync(program, args, {
    cwd: options?.cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined)
    return { code: 127, stdout: '', stderr: result.error.message };
  return {
    code: result.status ?? 1,
    stdout: result.stdout,
    stderr: result.stderr,
  };
};

/** Where a task is in its life, reduced from Pueue's status variants. */
export type TaskState =
  'queued' | 'running' | 'paused' | 'stashed' | 'locked' | 'done' | 'unknown';

/** How a finished task ended. */
type TaskResult =
  | { kind: 'success' }
  | { kind: 'failed'; code: number }
  | { kind: 'killed' }
  | { kind: 'other'; detail: string };

/** The parts of a Pueue task the worktree scripts read. The environment is never kept. */
export type PueueTask = {
  id: number;
  label: string | undefined;
  /** The task's working directory, as Pueue recorded it. */
  path: string;
  group: string;
  command: string;
  state: TaskState;
  /** Present once `state` is `done`. */
  result?: TaskResult;
};

export class PueueUnavailable extends Error {}

const stateByVariant = new Map<string, TaskState>([
  ['Queued', 'queued'],
  ['Running', 'running'],
  ['Paused', 'paused'],
  ['Stashed', 'stashed'],
  ['Locked', 'locked'],
  ['Done', 'done'],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Pueue's `result` value: `"Success"`, `"Killed"`, `{ "Failed": n }`, or another variant. */
function parseTaskResult(value: unknown): TaskResult {
  if (value === 'Success') return { kind: 'success' };
  if (value === 'Killed') return { kind: 'killed' };
  if (isRecord(value) && typeof value['Failed'] === 'number')
    return { kind: 'failed', code: value['Failed'] };
  if (typeof value === 'string') return { kind: 'other', detail: value };
  if (isRecord(value))
    return { kind: 'other', detail: Object.keys(value).join(',') || 'unknown' };
  return { kind: 'other', detail: 'unknown' };
}

/** One task from `pueue status --json`, or `undefined` for an entry without an id or path. */
function parseTask(value: unknown): PueueTask | undefined {
  if (!isRecord(value)) return undefined;
  const { id, label, path, group, command, status } = value;
  if (typeof id !== 'number' || typeof path !== 'string') return undefined;
  let state: TaskState = 'unknown';
  let result: TaskResult | undefined;
  // A status is either a bare variant name ("Locked") or an object with one variant key.
  if (typeof status === 'string') {
    state = stateByVariant.get(status) ?? 'unknown';
  } else if (isRecord(status)) {
    const variant = Object.keys(status)[0] ?? '';
    state = stateByVariant.get(variant) ?? 'unknown';
    const body = status[variant];
    if (state === 'done')
      result = parseTaskResult(isRecord(body) ? body['result'] : undefined);
  }
  return {
    id,
    label: typeof label === 'string' ? label : undefined,
    path,
    group: typeof group === 'string' ? group : 'default',
    command: typeof command === 'string' ? command : '',
    state,
    ...(result === undefined ? {} : { result }),
  };
}

/** Every task in a `pueue status --json` document; anything unreadable is a `PueueUnavailable`. */
export function parseStatus(text: string): PueueTask[] {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new PueueUnavailable('pueue status --json did not print JSON');
  }
  if (!isRecord(document) || !isRecord(document['tasks']))
    throw new PueueUnavailable('pueue status --json has no tasks object');
  const tasks: PueueTask[] = [];
  for (const entry of Object.values(document['tasks'])) {
    const task = parseTask(entry);
    if (task !== undefined) tasks.push(task);
  }
  return tasks.toSorted((left, right) => left.id - right.id);
}

/** The groups in a `pueue status --json` document. */
function parseGroups(text: string): string[] {
  try {
    const document: unknown = JSON.parse(text);
    return isRecord(document) && isRecord(document['groups'])
      ? Object.keys(document['groups'])
      : [];
  } catch {
    return [];
  }
}

/** A label for `kind` in the checkout at `checkout`: a task belongs to a directory, not a branch. */
export function taskLabel(kind: string, checkout: string): string {
  const digest = createHash('sha256')
    .update(canonicalPath(checkout))
    .digest('hex')
    .slice(0, 8);
  return `sempiternal-${kind}-${digest}`;
}

/** The tasks in `tasks` whose label and working directory both say they are this checkout's. */
export function ownedTasks(
  tasks: readonly PueueTask[],
  label: string,
  checkout: string,
): PueueTask[] {
  const path = canonicalPath(checkout);
  return tasks.filter(
    (task) => task.label === label && canonicalPath(task.path) === path,
  );
}

/** Whether a task in `state` has not finished. */
export function isLive(state: TaskState): boolean {
  return state !== 'done';
}

/** A variable name that looks like it holds a credential. `SSH_AUTH_SOCK` is not one. */
const credentialName =
  /(?:_KEY$|^KEY$|TOKEN|SECRET|PASSWORD|PASSPHRASE|CREDENTIAL)/i;

/** The names in `environment` that look like credentials, which `addTask` unsets with `env -u`. */
export function credentialNames(
  environment: Readonly<Record<string, string | undefined>>,
): string[] {
  return Object.keys(environment)
    .filter(
      (name) => environment[name] !== undefined && credentialName.test(name),
    )
    .toSorted();
}

/** The Pueue client the scripts use, over a `Runner` so tests can substitute a fake daemon. */
export class Pueue {
  readonly #runner: Runner;

  constructor(runner: Runner = defaultRunner) {
    this.#runner = runner;
  }

  #checked(args: string[], unset: readonly string[] = []): string {
    const command =
      unset.length === 0
        ? ['pueue', ...args]
        : ['env', ...unset.flatMap((name) => ['-u', name]), 'pueue', ...args];
    const result = this.#runner(command);
    if (result.code === 127)
      throw new PueueUnavailable(
        `pueue could not run (${result.stderr.trim()}); install Pueue and start its daemon with pueued -d`,
      );
    if (result.code !== 0) {
      const detail = (result.stderr.trim() || result.stdout.trim())
        .split('\n')
        .slice(-2)
        .join(' | ');
      throw new PueueUnavailable(
        `pueue ${args[0] ?? ''} failed (exit ${result.code}): ${detail}`,
      );
    }
    return result.stdout;
  }

  /** Every task the daemon knows. */
  tasks(): PueueTask[] {
    return parseStatus(this.#checked(['status', '--json']));
  }

  /** Create `group` with no limit on parallel tasks, unless it exists. */
  ensureGroup(group: string): void {
    const groups = parseGroups(this.#checked(['status', '--json']));
    if (!groups.includes(group)) this.#checked(['group', 'add', group]);
    this.#checked(['parallel', '--group', group, '0']);
  }

  /** Add `command` (one shell string, which Pueue runs with `sh -c`) and return its id. */
  addTask(options: {
    group: string;
    label: string;
    workingDirectory: string;
    command: string;
    environment: Readonly<Record<string, string | undefined>>;
  }): number {
    const output = this.#checked(
      [
        'add',
        '--group',
        options.group,
        '--label',
        options.label,
        '--working-directory',
        options.workingDirectory,
        '--print-task-id',
        '--',
        options.command,
      ],
      credentialNames(options.environment),
    );
    const id = Number.parseInt(output.trim(), 10);
    if (!Number.isInteger(id) || id < 0)
      throw new PueueUnavailable(
        `pueue add printed ${JSON.stringify(output.trim())}, not a task id`,
      );
    return id;
  }

  /**
   * Without `signal`, Pueue's own kill of the task's process and its children. With one, that
   * signal to the task's process only, so a supervisor can forward it and shut down in order.
   */
  kill(id: number, signal?: 'SIGTERM'): void {
    this.#checked(
      signal === undefined
        ? ['kill', String(id)]
        : ['kill', '--signal', signal, String(id)],
    );
  }

  /** Remove a finished task from the list. */
  remove(id: number): void {
    this.#checked(['remove', String(id)]);
  }

  /** The last `lines` lines of the task's log. */
  log(id: number, lines: number): string {
    return this.#checked(['log', String(id), '--lines', String(lines)]);
  }
}

/** Describe how a task ended, for a person. */
export function describeTask(task: PueueTask): string {
  const result = task.result;
  const ending =
    result === undefined
      ? `is ${task.state}`
      : result.kind === 'success'
        ? 'succeeded'
        : result.kind === 'failed'
          ? `failed with exit ${result.code}`
          : result.kind === 'killed'
            ? 'was killed'
            : `ended (${result.detail})`;
  return `Task ${task.id}${task.label === undefined ? '' : ` (${task.label})`} ${ending}.`;
}

import {
  controlWorktreeDevelopment,
  startWorktreeDevelopment,
} from './worktree-development.js';
import type { WorktreeDevelopmentOptions } from './worktree-development.js';
import type { ReplayReport } from '../replay.js';
import { TemporalOperationError } from '../protocol.js';
import {
  startTemporalServer,
  type TemporalServerOptions,
} from '../testing-server.js';
import {
  startConfiguredCodecServer,
  type ConfiguredCodecServerOptions,
} from './configured-codec-server.js';
import {
  beginOperatorOIDCLogin,
  clearOperatorOIDCSession,
  inspectOperatorOIDCSession,
  type OperatorOIDCLoginOptions,
  type OperatorOIDCSessionStatus,
} from '../operator-auth.js';
import type { CallContext } from './execute.js';
import type { HostOperationHandlers } from './host-operations.js';

export type LocalOperatorHostOptions = {
  servers?: Readonly<
    Record<
      string,
      | {
          namespaces: readonly string[];
          options?: TemporalServerOptions;
        }
      | {
          namespaces?: never;
          options: TemporalServerOptions & {
            configuration: NonNullable<TemporalServerOptions['configuration']>;
          };
        }
    >
  >;
  development?: Readonly<
    Record<string, Omit<WorktreeDevelopmentOptions, 'signal'>>
  >;
  codecs?: Readonly<Record<string, ConfiguredCodecServerOptions>>;
  oidc?: Readonly<Record<string, OperatorOIDCLoginOptions>>;
  replays?: Readonly<
    Record<string, (context: CallContext) => Promise<ReplayReport>>
  >;
};

function lookup<T>(
  entries: Readonly<Record<string, T>>,
  preset: string,
  operationId: string,
): T {
  if (!Object.hasOwn(entries, preset))
    throw new TemporalOperationError({
      operationId,
      code: 'NOT_FOUND',
      message: 'The host preset is unavailable.',
      outcome: 'not-dispatched',
      retry: 'do-not-retry',
    });
  return entries[preset]!;
}

function serialOperations() {
  const pending = new Map<string, Promise<unknown>>();
  function run<T>(preset: string, operation: () => Promise<T>) {
    const previous = pending.get(preset)?.catch(() => undefined);
    const result = Promise.resolve(previous).then(operation);
    pending.set(preset, result);
    const done = () => {
      if (pending.get(preset) === result) pending.delete(preset);
    };
    void result.then(done, done);
    return result;
  }
  return {
    run,
    settle: () => Promise.allSettled(pending.values()),
  };
}

type Addressable = { address: string; close(): Promise<void> };
const closed = { state: 'closed' } as const;

function manage<Configuration>(
  configurations: Readonly<Record<string, Configuration>>,
  kind: 'server' | 'codec',
  launch: (configuration: Configuration) => Promise<Addressable>,
) {
  const resources = new Map<string, Addressable>();
  const serial = serialOperations();
  let shutdown: Promise<void> | undefined;
  function state(name: string) {
    const running = resources.get(name);
    return running
      ? { state: 'running' as const, endpoint: running.address }
      : closed;
  }
  return {
    start: ({ preset }: { preset: string }, context: CallContext) =>
      serial.run(preset, async () => {
        if (shutdown) throw new Error('The operator host is closing.');
        const configuration = lookup(
          configurations,
          preset,
          `host.${kind}.start`,
        );
        context.signal.throwIfAborted();
        if (!resources.has(preset)) {
          context.markDispatched();
          resources.set(preset, await launch(configuration));
        }
        return state(preset);
      }),
    status: ({ preset }: { preset: string }) =>
      serial.run(preset, async () => {
        lookup(configurations, preset, `host.${kind}.status`);
        return state(preset);
      }),
    stop: ({ preset }: { preset: string }, context: CallContext) =>
      serial.run(preset, async () => {
        lookup(configurations, preset, `host.${kind}.stop`);
        const running = resources.get(preset);
        if (running) {
          context.signal.throwIfAborted();
          context.markDispatched();
          resources.delete(preset);
          await running.close();
        }
        return closed;
      }),
    close() {
      return (shutdown ??= (async () => {
        await serial.settle();
        const running = [...resources.values()];
        resources.clear();
        const results = await Promise.allSettled(
          running.map((resource) => resource.close()),
        );
        const failures = results.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : [],
        );
        if (failures.length)
          throw new AggregateError(
            failures,
            'Could not stop all local operator resources.',
          );
      })());
    },
  };
}

const signedOut = { state: 'unauthenticated' } as const;

function authenticationState(session: OperatorOIDCSessionStatus | undefined) {
  const expiration = session && Date.parse(session.expiresAt);
  return session && expiration && expiration > Date.now()
    ? {
        state: 'authenticated' as const,
        subject: session.subject,
        expiresAt: expiration,
      }
    : signedOut;
}

function manageAuthentication(
  configurations: NonNullable<LocalOperatorHostOptions['oidc']>,
) {
  const serial = serialOperations();
  const pending = new Map<
    string,
    {
      authorizationUrl: string;
      abort: AbortController;
      completion: Promise<OperatorOIDCSessionStatus>;
    }
  >();
  let shutdown: Promise<void> | undefined;
  return {
    login: ({ preset }: { preset: string }, context: CallContext) =>
      serial.run(preset, async () => {
        if (shutdown) throw new Error('The operator host is closing.');
        const configuration = lookup(configurations, preset, 'host.auth.login');
        const current = pending.get(preset);
        if (current)
          return { ...signedOut, authorizationUrl: current.authorizationUrl };
        context.signal.throwIfAborted();
        context.markDispatched();
        const abort = new AbortController();
        const lifetime = context.request.revocation
          ? AbortSignal.any([abort.signal, context.request.revocation])
          : abort.signal;
        const attempt = await beginOperatorOIDCLogin(configuration, lifetime);
        pending.set(preset, { ...attempt, abort });
        const done = () => pending.delete(preset);
        void attempt.completion.then(done, done);
        return { ...signedOut, authorizationUrl: attempt.authorizationUrl };
      }),
    status: ({ preset }: { preset: string }) =>
      serial.run(preset, async () => {
        const configuration = lookup(
          configurations,
          preset,
          'host.auth.status',
        );
        return authenticationState(
          await inspectOperatorOIDCSession(configuration.sessionFile),
        );
      }),
    logout: ({ preset }: { preset: string }, context: CallContext) =>
      serial.run(preset, async () => {
        const configuration = lookup(
          configurations,
          preset,
          'host.auth.logout',
        );
        const current = pending.get(preset);
        context.signal.throwIfAborted();
        context.markDispatched();
        if (current) {
          current.abort.abort();
          await Promise.allSettled([current.completion]);
        }
        await clearOperatorOIDCSession(configuration.sessionFile);
        return signedOut;
      }),
    async waitForLogin(preset: string) {
      await pending.get(preset)?.completion;
    },
    close() {
      return (shutdown ??= (async () => {
        await serial.settle();
        const active = [...pending.values()];
        for (const attempt of active) attempt.abort.abort();
        await Promise.allSettled(active.map((attempt) => attempt.completion));
      })());
    },
  };
}

function manageDevelopment(
  presets: NonNullable<LocalOperatorHostOptions['development']>,
) {
  const serial = serialOperations();
  const worktrees = new Map<
    string,
    Awaited<ReturnType<typeof startWorktreeDevelopment>>
  >();
  let closing = false;
  const handlers: Pick<
    HostOperationHandlers,
    'devUp' | 'devStatus' | 'devDown'
  > = {
    devUp: ({ preset }, context) =>
      serial.run(preset, async () => {
        if (closing) throw new Error('The operator host is closing.');
        const options = lookup(presets, preset, 'host.dev.up');
        const current = worktrees.get(preset);
        if (current) return current.state;
        context.markDispatched();
        const development = await startWorktreeDevelopment({
          ...options,
          signal: context.signal,
        });
        worktrees.set(preset, development);
        const forget = () => {
          if (worktrees.get(preset) === development) worktrees.delete(preset);
        };
        void development.finished.then(forget, forget);
        return development.state;
      }),
    devStatus: ({ preset }) =>
      serial.run(preset, () =>
        controlWorktreeDevelopment(
          'status',
          lookup(presets, preset, 'host.dev.status').worktree,
        ),
      ),
    devDown: ({ preset }, context) =>
      serial.run(preset, () => {
        const options = lookup(presets, preset, 'host.dev.down');
        context.markDispatched();
        return controlWorktreeDevelopment('down', options.worktree);
      }),
  };
  return {
    handlers,
    async close() {
      closing = true;
      await serial.settle();
      const results = await Promise.allSettled(
        [...worktrees.values()].map((development) => development.close()),
      );
      const failures = results.flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : [],
      );
      if (failures.length)
        throw new AggregateError(
          failures,
          'Could not close the owned development worktrees.',
        );
    },
  };
}

/** Own local subprocesses, codecs, and preconfigured OIDC/replay jobs for the lifetime of a trusted operator host. */
export function createLocalOperatorHost(options: LocalOperatorHostOptions) {
  const servers =
    options.servers &&
    manage(options.servers, 'server', (preset) =>
      preset.namespaces === undefined
        ? startTemporalServer(preset.options)
        : startTemporalServer(preset.namespaces, preset.options),
    );
  const codecs =
    options.codecs &&
    manage(options.codecs, 'codec', startConfiguredCodecServer);
  const development =
    options.development && manageDevelopment(options.development);
  const auth = options.oidc && manageAuthentication(options.oidc);
  const replays = options.replays;
  const handlers: HostOperationHandlers = {
    ...development?.handlers,
    ...(servers
      ? {
          serverStart: servers.start,
          serverStatus: servers.status,
          serverStop: servers.stop,
        }
      : {}),
    ...(codecs
      ? {
          codecStart: codecs.start,
          codecStatus: codecs.status,
          codecStop: codecs.stop,
        }
      : {}),
    ...(auth
      ? {
          authLogin: auth.login,
          authStatus: auth.status,
          authLogout: auth.logout,
        }
      : {}),
    ...(replays
      ? {
          historyReplay({ preset }, context) {
            context.signal.throwIfAborted();
            return lookup(replays, preset, 'host.history.replay')(context);
          },
        }
      : {}),
  };
  let shutdown: Promise<void> | undefined;
  function close() {
    return (shutdown ??= (async () => {
      const results = await Promise.allSettled([
        servers?.close(),
        codecs?.close(),
        auth?.close(),
        development?.close(),
      ]);
      const failures = results.flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : [],
      );
      if (failures.length)
        throw new AggregateError(
          failures,
          'Could not close the operator host.',
        );
    })());
  }
  return {
    handlers,
    close,
    waitForLogin: auth?.waitForLogin,
    [Symbol.asyncDispose]: close,
  };
}

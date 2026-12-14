# Worktree lifecycle

Worktrunk creates and removes the worktrees people make, each new checkout installs itself, and Pueue owns the development servers a checkout starts. Each checkout has its own ports, so two of them can run their servers and their browser tests at the same time. Each script's header has its exact contract.

## Creating a worktree

| Who creates it | How |
| --- | --- |
| A person at the terminal | `wt switch --create <branch> --base origin/main`. The `pre-start` hook in `.config/wt.toml` runs `node tooling/worktree/bootstrap.ts`, which checks the checkout is this repository and runs `pnpm install --frozen-lockfile`. The checkout is installed when `wt` returns. No server is started. |
| Claude Code (`--worktree`, isolated subagents, the desktop app) and Codex | Each creates its own worktrees. Run `pnpm install --frozen-lockfile` first. |

No script or workflow in this repository creates a worktree.

Worktrunk refuses unapproved project hooks when it has no terminal to ask on. Approving them is the owner's decision, made once per machine with `wt config approvals add`, and again whenever a hook command in `.config/wt.toml` changes. Automation therefore never passes `--yes`: it runs `wt` with `--no-hooks` and runs the bootstrap or `dev.ts stop` itself.

Claude Code is not routed through Worktrunk. Claude Code offers a `WorktreeCreate` hook that replaces its own `git worktree add`, and with that hook in place Claude Code 2.1.345 left every finished subagent's clean worktree behind and never called `WorktreeRemove`. Without the hook it removes them itself. Codex has no worktree hook.

The bootstrap warns when the running Node.js is not the version `.node-version` pins, because the install passes on another version.

## Ports

`tooling/worktree/ports.ts` gives every checkout one offset and adds it to each port:

- `SEMPITERNAL_TEST_PORT_OFFSET`, when set, is the offset (0 to 48300).
- Otherwise the main checkout and CI use 0.
- Otherwise a linked worktree derives a multiple of 100 from its own path.

| Port | Offset 0 | In a linked worktree |
| --- | --- | --- |
| Browser fixture previews | 4173, 4174 | plus the offset |
| Temporal UI previews (stubbed, live) | 4175, 4176 | plus the offset |
| Playground preview and static host | 4175, 4177 | plus the offset |
| Temporal servers the UI tests use | 17233 to 17235 | plus the offset |
| Development Temporal (gRPC) | 7233 | 10050 plus the offset |
| Development Temporal UI (Vite) | 5173 | 10051 plus the offset |
| Development playground (Vite) | 5174 | 10052 plus the offset |

A derived offset is never 0 or 1000 and never puts a port at or above 49152, so no two checkouts share a port and none is one the operating system hands out. `tooling/worktree/ports.test.ts` checks every offset a path can derive. Two worktrees whose paths hash to the same offset (one pair in about 300) fail loudly, because every server binds a strict port: set the variable in one of them.

The playground's own browser suite shares 4175 with the stubbed Temporal UI preview, so those two suites cannot run at the same time in one checkout. No script runs both.

The other fixtures (OIDC, mutual TLS, service authentication, the codec server, PostgreSQL) bind port 0 in temporary directories and need no offset.

## Running development servers

```sh
node tooling/worktree/dev.ts start [temporal|temporal-ui|playground]… [--wait] [--json]
node tooling/worktree/dev.ts status [service…] [--json]
node tooling/worktree/dev.ts logs [service…] [--lines <n>]
node tooling/worktree/dev.ts stop [service…] [--json]
```

With no service named, a command covers all three. A server is started only on request: most agent worktrees need tests, not a server.

| Service | What it runs |
| --- | --- |
| `temporal` | What `pnpm dev:temporal` runs: the embedded Temporal server on this checkout's database, `.toolkit/development/temporal.sqlite`. |
| `temporal-ui` | What `pnpm --filter temporal-ui run dev` runs, with its `local` connection pointed at this checkout's `temporal`. |
| `playground` | What `pnpm --filter @temporal-toolkit/playground run dev` runs. |

`start` adds `tooling/worktree/serve.ts <service>` to the `sempiternal-dev` Pueue group. That supervisor is the task's own process: it runs the build steps, starts the server directly, and records the address in `.toolkit/worktree/<service>.json`. Temporal's address comes from the ready line the server prints. `status` reads that record, so `status --json` is the one place to ask for a checkout's addresses. It never infers a server from a port number.

A task is not `pnpm run dev`, because of how it is stopped: `pueue kill --signal SIGTERM` reaches the task's own process only, and a package manager does not pass the signal on.

`status` gives each service one state: `stopped`, `queued`, `paused`, `stashed`, `starting`, `ready`, `failed`, `external` (a recorded server answers and no task of this checkout runs it) or `unavailable` (Pueue cannot be read, or two live tasks claim the service).

`stop` signals only a task whose label and working directory both match this checkout. It sends the task SIGTERM, which the supervisor forwards to its server, and after 15 seconds Pueue's kill of the task and its children follows. With no such task, `stop` signals nothing: it succeeds when no recorded server answers, and otherwise names the server and refuses. It refuses before it signals anything. So removing a worktree never ends a server someone started by hand, and never needs Pueue's daemon.

`start` and `stop` share a per-checkout lock, `.toolkit/worktree/dev.lock`. Everything these scripts write is under `.toolkit/`, which Git ignores, so `wt remove` does not see it as untracked.

## Removing a worktree

- **A person at the terminal:** `wt remove <branch>`. The `pre-remove` hook runs `dev.ts stop` and aborts the removal if it refuses.
- **Claude Code and Codex:** each removes its own worktrees. Run `node tooling/worktree/dev.ts stop` before a worktree that started a server is removed.
- **Backstop:** the owner's disk sweep removes idle worktrees with plain Git, so it runs no hook. A server whose checkout is gone stays listed in Pueue until `pueue kill <id>` ends it.

## Pueue

- **No limit on parallel tasks.** The `sempiternal-dev` group is set to `parallel 0`, which means unlimited. Pueue's `default` group runs one task at a time, so a second checkout's server queued there would wait forever behind the first.
- **Ownership is label plus working directory.** The label holds the service and a hash of the checkout's path. A label can be reused by hand, and one directory holds every service.
- **Credentials are kept out of Pueue's state.** Pueue stores the environment of `pueue add` and prints it in `pueue status --json`. The scripts unset variables named like credentials (`*_KEY`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `*CREDENTIAL*`) before adding a task, and never print the raw status. To look at it by hand, drop the environments: `pueue status --json | jq 'del(.tasks[].envs)'`.

## What this repository does not use

**Portless.** Sign-in here is bound to literal loopback, so a named HTTPS origin would break it rather than help:

- The application's OIDC callback is its `ORIGIN` followed by `/auth/sso/callback`. The command-line launcher sets `ORIGIN` to `http://127.0.0.1:<port>` unless `ui start --public-origin` names an HTTPS address, and `applications/temporal-ui/src/lib/server/oidc/configuration.ts` refuses plain HTTP on anything but a literal loopback address.
- The command line's login listens for its redirect on `127.0.0.1` (`packages/web/src/operator-auth.ts`).
- The session cookies have no `__Host-` prefix and are `secure` only over HTTPS.
- The mutual TLS and service authentication fixtures issue their certificates for `IP:127.0.0.1` on each run.

Revisit this when the application gains passkeys, a `__Host-` cookie, or a development origin other than loopback.

**A background mode for long runs.** The repository has no remote runner. The heavy suites (`pnpm verify`, the live browser project) run in `.github/workflows/verify.yml`, so there is no local wait to queue in Pueue.

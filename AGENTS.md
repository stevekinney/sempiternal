# Project guidance

Sempiternal is a pnpm workspace on the Node.js version `.node-version` pins. Repository tooling lives in `tooling/` and runs with `node`.

## Public toolkit and private applications

This repository ships the open-source Temporal operator UI, CLI, MCP server, and reusable packages. Build internal demos, hosted customer applications, and their private deployment configuration in `stevekinney/sempiternal-cloud`. Keep demo routes, seeded data, demo auth and storage, migrations, and demo packaging out of this repository, including behind an environment flag, alternate entry point, or private deployment profile. Local examples and test fixtures may illustrate released OSS behavior without adding demo features to the shipped packages.

Before editing for a Linear issue, check the owning repository against the ticket, `git remote get-url origin`, and the paths the task would change. Stop and correct the issue if private work targets this repository or the issue assumes a deployment choice the owner has not approved. For a private app that needs a reusable OSS capability, give that capability its own issue and pull request with an OSS use case. The private app consumes it as a dependency.

## Worktrees

Mechanics: [worktree lifecycle](documentation/worktree-lifecycle.md).

- Create a worktree by hand with `wt switch --create <branch> --base origin/main`; its `pre-start` hook installs the checkout. Never pass `--yes` to `wt`: approving hooks is the owner's decision, and automation runs `wt` with `--no-hooks`.
- A worktree Claude Code or Codex created runs `pnpm install --frozen-lockfile` before anything else. Leave those worktrees to the product that made them: do not add a `WorktreeCreate` hook.
- Run development servers with `node tooling/worktree/dev.ts start [temporal|temporal-ui|playground]… [--wait]`, and read their addresses with `status --json`, their output with `logs`, and end them with `stop`. Each checkout has its own ports, so never hard-code one, never stop a server by command name, and never print raw `pueue status --json`: it carries each task's environment.

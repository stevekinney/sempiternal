# Project guidance

Sempiternal is a pnpm workspace on the Node.js version `.node-version` pins. Repository tooling lives in `tooling/` and runs with `node`.

## Worktrees

Mechanics: [worktree lifecycle](documentation/worktree-lifecycle.md).

- Create a worktree by hand with `wt switch --create <branch> --base origin/main`; its `pre-start` hook installs the checkout. Never pass `--yes` to `wt`: approving hooks is the owner's decision, and automation runs `wt` with `--no-hooks`.
- A worktree Claude Code or Codex created runs `pnpm install --frozen-lockfile` before anything else. Leave those worktrees to the product that made them: do not add a `WorktreeCreate` hook.
- Run development servers with `node tooling/worktree/dev.ts start [temporal|temporal-ui|playground]… [--wait]`, and read their addresses with `status --json`, their output with `logs`, and end them with `stop`. Each checkout has its own ports, so never hard-code one, never stop a server by command name, and never print raw `pueue status --json`: it carries each task's environment.

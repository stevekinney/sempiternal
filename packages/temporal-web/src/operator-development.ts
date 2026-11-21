import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  controlWorktreeDevelopment,
  startWorktreeDevelopment,
} from './server/worktree-development.js';
import type { WorktreeDevelopmentOptions } from './server/worktree-development.js';

export async function runOperatorDevelopment(args: readonly string[]) {
  const usage =
    'Usage: temporal dev up --module PATH [--worktree PATH] | temporal dev status|down [--worktree PATH]';
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      module: { type: 'string' },
      worktree: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [action] = positionals;
  const output = (value: unknown) =>
    process.stdout.write(JSON.stringify(value) + '\n');
  if (values.help) {
    process.stdout.write(usage + '\n');
    return;
  }
  if (positionals.length !== 1) throw new Error(usage);
  if (action === 'down' || action === 'status') {
    if (values.module) throw new Error(usage);
    output(await controlWorktreeDevelopment(action, values.worktree));
    return;
  }
  if (action !== 'up' || !values.module) throw new Error(usage);
  const configuration: WorktreeDevelopmentOptions = (
    await import(pathToFileURL(resolve(values.module)).href)
  ).default;
  if (!configuration?.worker || typeof configuration.seed !== 'function')
    throw new Error(
      'The development module must define worker options and a seed function.',
    );
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await using development = await startWorktreeDevelopment({
      ...configuration,
      worktree: values.worktree ?? configuration.worktree,
      signal: controller.signal,
    });
    output(development.state);
    const shutdown = () => {
      void development.close().catch(() => undefined);
    };
    controller.signal.addEventListener('abort', shutdown, { once: true });
    if (controller.signal.aborted) shutdown();
    try {
      await development.finished;
    } finally {
      controller.signal.removeEventListener('abort', shutdown);
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { ReplayWorkerOptions } from '@temporalio/worker';
import { readLocalFile } from './operator-configuration.js';
import { replayCorpus, replayHistories } from './server/replay.js';

const usage =
  'Usage: temporal history replay --bundle PATH (--corpus FILE | --history FILE_OR_DIRECTORY [--history FILE_OR_DIRECTORY ...]) [--module PATH]';

async function* historyFiles(paths: readonly string[]) {
  for (const path of paths) {
    if (!(await stat(path)).isDirectory()) {
      yield path;
      continue;
    }
    const entries = await readdir(path, { withFileTypes: true });
    const names = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
    if (!names.length) throw new Error(`No JSON History files in ${path}.`);
    for (const name of names) yield join(path, name);
  }
}

async function* readHistories(paths: readonly string[]) {
  for await (const name of historyFiles(paths)) {
    if (!(await stat(name)).isFile())
      throw new Error(`History is not a regular file: ${name}`);
    const contents = await readFile(name, 'utf8');
    let history: unknown;
    try {
      history = JSON.parse(contents);
    } catch {
      history = undefined;
    }
    yield { name, history };
  }
}

export async function runOperatorReplay(arguments_: readonly string[]) {
  const { values } = parseArgs({
    args: [...arguments_],
    options: {
      bundle: { type: 'string' },
      history: { type: 'string', multiple: true },
      corpus: { type: 'string' },
      module: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(usage + '\n');
    return;
  }
  if (
    !values.bundle ||
    (values.corpus === undefined
      ? !values.history?.length
      : !values.corpus || values.history !== undefined)
  )
    throw new Error(usage);
  const { DefaultLogger, Runtime } = await import('@temporalio/worker');
  Runtime.install({
    logger: new DefaultLogger('WARN'),
    telemetryOptions: { logging: { forward: {} } },
  });
  const options: ReplayWorkerOptions = values.module
    ? (await import(pathToFileURL(resolve(values.module)).href)).default
    : {};
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new Error(
      'The replay module must default-export SDK replay options.',
    );
  const workerOptions = {
    ...options,
    workflowBundle: { codePath: resolve(values.bundle) },
  };
  const report = values.corpus
    ? await replayCorpus(
        JSON.parse(await readLocalFile(values.corpus, 20 * 1024 * 1024)),
        workerOptions,
      )
    : await replayHistories(readHistories(values.history ?? []), workerOptions);
  process.stdout.write(JSON.stringify(report) + '\n');
  if (report.results.some((result) => result.status !== 'passed'))
    process.exitCode = 1;
}

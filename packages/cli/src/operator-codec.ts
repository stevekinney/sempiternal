import { parseArgs } from 'node:util';
import { startConfiguredCodecServer } from 'sempiternal-web/server';
import { codecFlags } from './operator-flags.js';

/** Run `codec start`, reporting one JSON readiness line and honoring stdin EOF or cancellation. */
export async function runCodecCommand(
  arguments_: readonly string[],
  io: {
    stdin?: NodeJS.ReadableStream;
    stdout?: NodeJS.WritableStream;
    stderr?: NodeJS.WritableStream;
    signal?: AbortSignal;
  } = {},
) {
  const stdin: NodeJS.ReadableStream = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const usage =
    'Usage: sempiternal codec start (--key-file PATH | --module PATH) [--port PORT] [--allow-origin ORIGIN] [--shutdown-on-stdin-close]\n';
  if (
    !arguments_.length ||
    arguments_.includes('--help') ||
    arguments_.includes('-h')
  ) {
    stdout.write(usage);
    return 0;
  }
  if (arguments_[0] !== 'start') {
    stderr.write(usage);
    return 2;
  }
  try {
    const { values, positionals } = parseArgs({
      args: arguments_.slice(1),
      strict: true,
      allowPositionals: true,
      options: codecFlags,
    });
    if (
      positionals.length ||
      (values['key-file'] === undefined) === (values.module === undefined)
    ) {
      stderr.write(
        'Usage: sempiternal codec start (--key-file PATH | --module PATH) [options]\n',
      );
      return 2;
    }
    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) return 2;
    const lifetime = new AbortController();
    const stop = () => lifetime.abort();
    const signal = io.signal
      ? AbortSignal.any([io.signal, lifetime.signal])
      : lifetime.signal;
    const watchStdin = values['shutdown-on-stdin-close'];
    if (!io.signal) {
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    }
    if (watchStdin) {
      stdin.once('end', stop);
      stdin.resume();
    }
    try {
      if (signal.aborted) return 0;
      await using server = await startConfiguredCodecServer({
        port,
        keyFile: values['key-file'],
        modulePath: values.module,
        allowedOrigins: values['allow-origin'],
      });
      if (signal.aborted) return 0;
      stdout.write(`${JSON.stringify({ address: server.address })}\n`);
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    } finally {
      if (!io.signal) {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      }
      if (watchStdin) {
        stdin.off('end', stop);
        stdin.pause();
      }
    }
    return 0;
  } catch (error) {
    stderr.write(
      `${error instanceof Error ? error.message : 'Codec Server failed.'}\n`,
    );
    return 1;
  }
}

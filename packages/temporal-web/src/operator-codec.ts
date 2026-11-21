import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  randomBytes,
} from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import proto from '@temporalio/proto';
import type { PayloadCodec } from '@temporalio/common';
import {
  startCodecServer,
  type CodecServerOptions,
} from './server/codec-server.js';

const encoding = 'binary/toolkit-aes-gcm';
const keySize = 32;
const nonceSize = 12;
const tagSize = 16;

export type RunningCodecServer = {
  address: string;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
};

export type ConfiguredCodecServerOptions = {
  port?: number;
  keyFile?: string;
  modulePath?: string;
  allowedOrigins?: readonly string[];
};

const { Payload } = proto.temporal.api.common.v1;

async function readKey(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const information = await file.stat();
    if (!information.isFile() || information.size !== keySize)
      throw new Error(
        'Codec key file must be a regular file containing exactly 32 raw bytes.',
      );
    const key = await file.readFile();
    if (key.length !== keySize)
      throw new Error(
        'Codec key file must be a regular file containing exactly 32 raw bytes.',
      );
    return key;
  } finally {
    await file.close();
  }
}

function createAesCodec(key: Buffer): PayloadCodec {
  const secret = createSecretKey(key);
  key.fill(0);
  return {
    async encode(payloads) {
      return payloads.map((payload) => {
        const nonce = randomBytes(nonceSize);
        const cipher = createCipheriv('aes-256-gcm', secret, nonce);
        cipher.setAAD(Buffer.from(encoding));
        const encrypted = Buffer.concat([
          cipher.update(Payload.encode(payload).finish()),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
        return Payload.fromObject({
          metadata: { encoding: Buffer.from(encoding) },
          data: Buffer.concat([nonce, encrypted]),
        });
      });
    },
    async decode(payloads) {
      return payloads.map((payload) => {
        if (
          Buffer.from(payload.metadata?.encoding ?? []).toString() !== encoding
        )
          return payload;
        const sealed = Buffer.from(payload.data ?? []);
        if (sealed.length < nonceSize + tagSize)
          throw new Error('Invalid AES-GCM payload');
        const nonce = sealed.subarray(0, nonceSize);
        const ciphertext = sealed.subarray(nonceSize, -tagSize);
        const tag = sealed.subarray(-tagSize);
        const decipher = createDecipheriv('aes-256-gcm', secret, nonce);
        decipher.setAAD(Buffer.from(encoding));
        decipher.setAuthTag(tag);
        return Payload.decode(
          Buffer.concat([decipher.update(ciphertext), decipher.final()]),
        );
      });
    },
  };
}

async function loadModule(path: string): Promise<CodecServerOptions> {
  path = resolve(path);
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile())
      throw new Error('Codec module must be a regular file.');
  } finally {
    await file.close();
  }
  const loaded = await import(pathToFileURL(path).href);
  const options = loaded.default;
  if (!options || typeof options !== 'object')
    throw new Error('Codec module must default-export Codec Server options.');
  return options as CodecServerOptions;
}

/** Start the standalone loopback Codec Server used by the CLI and local Temporal host. */
export async function startConfiguredCodecServer(
  options: ConfiguredCodecServerOptions,
): Promise<RunningCodecServer> {
  if ((options.keyFile === undefined) === (options.modulePath === undefined))
    throw new Error('Specify exactly one Codec key file or module path.');
  const configured = options.keyFile
    ? { codec: createAesCodec(await readKey(options.keyFile)) }
    : await loadModule(options.modulePath!);
  const origins = [
    ...(configured.allowedOrigins ?? []),
    ...(options.allowedOrigins ?? []),
  ];
  return startCodecServer({
    ...configured,
    allowedOrigins: origins,
    port: options.port,
  });
}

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
  const stdin = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const usage =
    'Usage: temporal codec start (--key-file PATH | --module PATH) [--port PORT] [--allow-origin ORIGIN] [--shutdown-on-stdin-close]\n';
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
      options: {
        port: { type: 'string', default: '8081' },
        'key-file': { type: 'string' },
        module: { type: 'string' },
        'allow-origin': { type: 'string', multiple: true },
        'shutdown-on-stdin-close': { type: 'boolean' },
      },
    });
    if (
      positionals.length ||
      (values['key-file'] === undefined) === (values.module === undefined)
    ) {
      stderr.write(
        'Usage: temporal codec start (--key-file PATH | --module PATH) [options]\n',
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

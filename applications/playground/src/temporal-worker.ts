/// <reference lib="webworker" />
import type { BrowserRequest } from './protocol';

type GoRuntime = {
  importObject: WebAssembly.Imports;
  run(instance: WebAssembly.Instance): Promise<void>;
};

declare const self: DedicatedWorkerGlobalScope & { Go: new () => GoRuntime };

async function download(
  assets: URL,
  encoding: 'br' | 'gzip',
): Promise<ReadableStream<Uint8Array> | undefined> {
  const response = await fetch(
    new URL(encoding === 'br' ? 'temporal.br' : 'temporal.gz', assets),
  );
  if (!response.ok || !response.body) {
    throw new Error(
      `The Temporal engine could not be downloaded (HTTP ${response.status}).`,
    );
  }
  // Fetch already decoded the body if the static host set Content-Encoding.
  if (response.headers.get('content-encoding') === encoding)
    return response.body;

  let decoder: DecompressionStream;
  try {
    const format = encoding === 'br' ? 'brotli' : 'gzip';
    decoder = new DecompressionStream(format as CompressionFormat);
  } catch {
    await response.body.cancel();
    return undefined;
  }
  return response.body.pipeThrough(decoder);
}

async function boot(baseURL: string) {
  const assets = new URL('engine/', baseURL);
  self.importScripts(new URL('wasm_exec.js', assets).href);
  const engine =
    (await download(assets, 'br')) ?? (await download(assets, 'gzip'));
  if (!engine)
    throw new Error('This browser cannot decompress the Temporal engine.');

  const go = new self.Go();
  const stream = new Response(engine, {
    headers: { 'content-type': 'application/wasm' },
  });
  const { instance } = await WebAssembly.instantiateStreaming(
    stream,
    go.importObject,
  );
  await go.run(instance);
  throw new Error('The Temporal engine stopped.');
}

self.onmessage = ({ data }: MessageEvent<BrowserRequest>) => {
  if (data.type !== 'boot') return;
  self.onmessage = null;
  void boot(data.baseURL).catch((error: unknown) => {
    self.postMessage({
      type: 'fatal',
      message:
        error instanceof Error ? error.message : 'Temporal could not start.',
    });
  });
};

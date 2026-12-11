import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { browserTestPort } from '../../../tooling/browser-test-ports.ts';

const root = new URL('../dist/', import.meta.url);
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.br': 'application/octet-stream',
  '.gz': 'application/octet-stream',
};

createServer(async (request, response) => {
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  const asset = pathname === '/' ? '/index.html' : pathname;
  if (
    !/^\/(?:index\.html|(?:assets|engine)\/[\w.-]+\.(?:js|css|br|gz))$/.test(
      asset,
    )
  ) {
    response.writeHead(404).end();
    return;
  }
  const file = new URL('.' + asset, root);
  const information = await stat(file).catch(() => undefined);
  if (!information?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': types[extname(asset)] ?? 'application/octet-stream',
    'Content-Length': information.size,
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const contents = createReadStream(file);
  response.on('close', () => contents.destroy());
  contents.on('error', (error) => response.destroy(error));
  contents.pipe(response);
}).listen(browserTestPort(4177), '127.0.0.1');

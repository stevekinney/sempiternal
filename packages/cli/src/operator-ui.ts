import { parseArgs } from 'node:util';
import { z } from 'zod';
import { uiFlags } from './operator-flags.js';
import { launchUi } from './ui-launcher.js';

const port = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().min(0).max(65535));

/**
 * The origin from `--public-origin`: `https` with no path, query, fragment or credentials, because a
 * browser reaching the UI through ingress must not send its session over plain HTTP.
 */
function publicOrigin(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  let url: URL | undefined;
  try {
    url = new URL(raw);
  } catch {
    url = undefined;
  }
  if (
    url === undefined ||
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    raw.includes('?') ||
    raw.includes('#')
  )
    throw new Error(
      '--public-origin must be an https origin with no path, such as https://temporal.example.com.',
    );
  return url.origin;
}

/** Run the Temporal UI as a loopback process attached to an existing Temporal frontend. */
export async function runOperatorUi(args: readonly string[]) {
  const { values } = parseArgs({ args, options: uiFlags });
  const address = values.address ?? '127.0.0.1:7233';
  const endpoint = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d+)$/i.exec(address);
  if (!endpoint || !port.safeParse(endpoint[2]).success)
    throw new Error('--address must name a Temporal frontend as host:port.');
  const caFile = values['tls-ca-path'];
  const certFile = values['tls-cert-path'];
  const keyFile = values['tls-key-path'];
  if ((certFile === undefined) !== (keyFile === undefined))
    throw new Error(
      'Specify both --tls-cert-path and --tls-key-path for mTLS.',
    );
  const serverName = values['tls-server-name'];
  const origin = publicOrigin(values['public-origin']);
  const tls = Boolean(values.tls || caFile || certFile || serverName);
  const ui = await launchUi({
    port: port.parse(values.port ?? '8233'),
    connection: {
      address,
      namespace: values.namespace,
      tls: tls || undefined,
      tlsCaPath: caFile,
      tlsCertPath: certFile,
      tlsKeyPath: keyFile,
      tlsServerName: tls
        ? (serverName ?? endpoint[1]!.replace(/^\[|\]$/g, ''))
        : undefined,
      codecEndpoint: values['codec-endpoint'],
    },
    oidcConfig: values['oidc-config'],
    publicOrigin: origin,
    log: (text) => process.stderr.write(text),
  });
  const stop = () => void ui.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  if (values['shutdown-on-stdin-close']) {
    process.stdin.once('end', stop);
    process.stdin.resume();
    if (process.stdin.readableEnded) stop();
  }
  try {
    process.stdout.write(JSON.stringify({ uiUrl: ui.url }) + '\n');
    return await ui.exited;
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    if (values['shutdown-on-stdin-close']) {
      process.stdin.off('end', stop);
      process.stdin.pause();
    }
  }
}

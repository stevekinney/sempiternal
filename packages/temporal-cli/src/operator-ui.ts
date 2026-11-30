import { parseArgs } from 'node:util';
import { spawnNativeTemporalUi } from 'temporal-web/testing/server';
import { z } from 'zod';
import { uiFlags } from './operator-flags.js';

const port = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().min(1).max(65535));

/** Run the bundled UI as a loopback process attached to an existing Temporal frontend. */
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
  const child = spawnNativeTemporalUi(
    {
      address,
      port: port.parse(values.port ?? '8233'),
      oidcConfig: values['oidc-config'],
      codecEndpoint: values['codec-endpoint'],
      tls:
        values.tls || caFile || certFile || serverName
          ? {
              caFile,
              certFile,
              keyFile,
              serverName: serverName ?? endpoint[1]!.replace(/^\[|\]$/g, ''),
              enableHostVerification: true,
            }
          : undefined,
    },
    values['native-executable'],
  );
  const stop = () => child.stdin.end();
  child.stdin.on('error', stop);
  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  if (values['shutdown-on-stdin-close']) {
    process.stdin.once('end', stop);
    process.stdin.resume();
    if (process.stdin.readableEnded) stop();
  }
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code ?? 1));
    });
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    if (values['shutdown-on-stdin-close']) {
      process.stdin.off('end', stop);
      process.stdin.pause();
    }
  }
}

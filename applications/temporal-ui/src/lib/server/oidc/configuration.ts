// The OIDC provider settings file, read with the rules the toolkit's earlier Go UI server used, so a
// file that worked with it works here and one it refused is refused: a regular file of at most 64 KiB, an `https` provider (or loopback `http`), no
// credentials or fragment in a URL, a client ID, and a callback that can only be this app's own.
// The callback is the application's public origin followed by `/auth/sso/callback`: the loopback
// address it listens on, or the `https` address a browser reaches it at through ingress.

import { open } from 'node:fs/promises';
import { isIP } from 'node:net';
import { parse } from 'yaml';
import { z } from 'zod';

export const maximumOidcFileBytes = 64 * 1024;
export const callbackPath = '/auth/sso/callback';

export type OidcConfiguration = {
  providerUrl: string;
  issuerUrl?: string;
  clientId: string;
  clientSecret?: string;
  /** Always begins with `openid`. */
  scopes: string[];
  /** The application's public origin followed by `/auth/sso/callback`. */
  callbackUrl: string;
  /** Extra query parameters for the authorization request. */
  options: Record<string, string>;
  /** Send the ID token instead of the access token as the Temporal bearer. */
  useIdTokenAsBearer: boolean;
};

const fileSchema = z.looseObject({
  label: z.string().optional(),
  type: z.string().optional(),
  providerUrl: z.string().optional(),
  issuerUrl: z.string().optional(),
  clientId: z.string().optional(),
  clientSecret: z.string().optional(),
  scopes: z.array(z.string()).optional(),
  callbackUrl: z.string().optional(),
  options: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
  useIdTokenAsBearer: z.boolean().optional(),
});

function isLoopbackAddress(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '');
  if (isIP(bare) === 4) return bare.split('.')[0] === '127';
  if (isIP(bare) === 6) return bare === '::1';
  return false;
}

/** `https`, or `http` to a literal loopback address when `allowLoopbackHttp`; never credentials or a fragment. */
export function secureHttpUrl(
  raw: string,
  allowLoopbackHttp: boolean,
): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hostname === '' || url.username !== '' || url.password !== '')
    return false;
  if (raw.includes('#')) return false;
  return (
    url.protocol === 'https:' ||
    (allowLoopbackHttp &&
      url.protocol === 'http:' &&
      isLoopbackAddress(url.hostname))
  );
}

/**
 * The origin a browser reaches the application at, or `undefined` when it cannot carry a sign-in callback:
 * it must be `https`, or `http` to a literal loopback address, with no path, query or fragment.
 */
export function publicOrigin(raw: string): string | undefined {
  if (!secureHttpUrl(raw, true)) return undefined;
  const url = new URL(raw);
  if (url.pathname !== '/' || url.search !== '' || raw.includes('?'))
    return undefined;
  return url.origin;
}

async function readBoundedFile(path: string): Promise<string> {
  const unreadable = () =>
    new Error('Could not read the Temporal UI OIDC configuration file.');
  let file;
  try {
    file = await open(path, 'r');
  } catch {
    throw unreadable();
  }
  try {
    const information = await file.stat();
    if (!information.isFile()) throw unreadable();
    const buffer = Buffer.alloc(maximumOidcFileBytes + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maximumOidcFileBytes)
      throw new Error('Invalid Temporal UI OIDC configuration file.');
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await file.close();
  }
}

/** Reads and checks the OIDC file for an application that browsers reach at `origin`. */
export async function loadOidcConfiguration(
  path: string,
  origin: string,
): Promise<OidcConfiguration> {
  const applicationOrigin = publicOrigin(origin);
  if (applicationOrigin === undefined)
    throw new Error(
      'Temporal UI OIDC needs an https origin, or http on a loopback address, with no path.',
    );
  const text = await readBoundedFile(path);
  let parsed: z.output<typeof fileSchema>;
  try {
    parsed = fileSchema.parse(parse(text));
  } catch {
    throw new Error('Invalid Temporal UI OIDC configuration file.');
  }
  const providerUrl = parsed.providerUrl ?? '';
  const clientId = parsed.clientId ?? '';
  if (!secureHttpUrl(providerUrl, true) || clientId === '')
    throw new Error('Temporal UI OIDC requires a provider URL and client ID.');
  if (
    parsed.issuerUrl !== undefined &&
    parsed.issuerUrl !== '' &&
    !secureHttpUrl(parsed.issuerUrl, providerUrl.startsWith('http://'))
  )
    throw new Error('Invalid Temporal UI OIDC issuer URL.');
  const callbackUrl = `${applicationOrigin}${callbackPath}`;
  if (
    parsed.callbackUrl !== undefined &&
    parsed.callbackUrl !== '' &&
    parsed.callbackUrl !== callbackUrl
  )
    throw new Error(`Temporal UI OIDC callback must be ${callbackUrl}.`);
  const scopes = parsed.scopes ?? [];
  return {
    providerUrl,
    issuerUrl: parsed.issuerUrl || undefined,
    clientId,
    clientSecret: parsed.clientSecret || undefined,
    scopes: scopes.includes('openid') ? scopes : ['openid', ...scopes],
    callbackUrl,
    options: Object.fromEntries(
      Object.entries(parsed.options ?? {}).map(([key, value]) => [
        key,
        String(value),
      ]),
    ),
    useIdTokenAsBearer: parsed.useIdTokenAsBearer ?? false,
  };
}

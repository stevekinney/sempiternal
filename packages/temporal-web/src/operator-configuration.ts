import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { createHttpCodec } from './codecs.js';
import type { ConnectionContext } from './references.js';
import { identifierSchema, namespaceSchema } from './references.js';

const endpointSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
}, 'Expected an HTTP(S) Codec Server base URL without credentials, query, or fragment.');

const profileSchema = z.strictObject({
  address: identifierSchema.optional(),
  namespace: namespaceSchema.optional(),
  context: identifierSchema.optional(),
  tls: z.boolean().optional(),
  cluster: z.boolean().optional(),
  bearerTokenFile: identifierSchema.optional(),
  oidcSessionFile: identifierSchema.optional(),
  codecEndpoint: endpointSchema.optional(),
  codecBearerTokenFile: identifierSchema.optional(),
});

const profileNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
const profilesSchema = z.strictObject({
  profiles: z.record(profileNameSchema, profileSchema),
});

export type OperatorConnectionOverrides = z.input<typeof profileSchema> & {
  profile?: string;
  profilesFile?: string;
};

export type OperatorConnectionConfiguration = z.output<typeof profileSchema> & {
  address: string;
  namespace: string;
  context: string;
  tls: boolean;
  cluster: boolean;
  profile?: string;
};

export function defaultOperatorDirectory() {
  const configuration =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : process.platform === 'win32'
        ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
        : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configuration, 'temporal-toolkit');
}

export async function readText(stream: AsyncIterable<Buffer>, limit: number) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > limit) throw new Error('Input exceeds the size limit.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

export async function readLocalFile(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const information = await file.stat();
    if (!information.isFile() || information.size > limit)
      throw new Error('Input requires a regular file within the size limit.');
    return await readText(file.createReadStream({ autoClose: false }), limit);
  } finally {
    await file.close();
  }
}

export function isLiteralLoopback(host: string) {
  return host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));
}

/** Resolve a named operator profile and explicit overrides for a trusted Node host. */
export async function resolveOperatorConnection(
  overrides: OperatorConnectionOverrides = {},
): Promise<OperatorConnectionConfiguration> {
  const { profile, profilesFile, ...explicit } = overrides;
  let selected: z.output<typeof profileSchema> = {};
  if (profilesFile !== undefined && profile === undefined)
    throw new Error('--profiles-file requires --profile.');
  if (profile !== undefined) {
    if (!profileNameSchema.safeParse(profile).success)
      throw new Error('Invalid operator profile name.');
    const path = resolve(
      profilesFile ??
        process.env.TEMPORAL_PROFILES_FILE ??
        join(defaultOperatorDirectory(), 'profiles.json'),
    );
    let profiles: z.output<typeof profilesSchema>['profiles'];
    try {
      profiles = profilesSchema.parse(
        JSON.parse(await readLocalFile(path, 1024 * 1024)),
      ).profiles;
    } catch {
      throw new Error(
        'Could not load connection profiles. Provide a valid profiles JSON file.',
      );
    }
    if (!Object.hasOwn(profiles, profile))
      throw new Error(`Unknown operator profile "${profile}".`);
    selected = { ...profiles[profile] };
    for (const key of [
      'bearerTokenFile',
      'oidcSessionFile',
      'codecBearerTokenFile',
    ] as const) {
      if (selected[key] !== undefined)
        selected[key] = resolve(dirname(path), selected[key]);
    }
  }
  const fields = Object.fromEntries(
    Object.entries(explicit).filter(([, value]) => value !== undefined),
  );
  const replacesTemporalCredential =
    explicit.bearerTokenFile !== undefined ||
    explicit.oidcSessionFile !== undefined;
  if (
    (selected.bearerTokenFile || selected.oidcSessionFile) &&
    !replacesTemporalCredential &&
    ((explicit.address !== undefined &&
      explicit.address !== (selected.address ?? '127.0.0.1:7233')) ||
      (explicit.tls !== undefined && explicit.tls !== (selected.tls ?? false)))
  )
    throw new Error(
      'Select an explicit credential file when overriding the address or TLS mode of an authenticated profile.',
    );
  if (
    selected.codecBearerTokenFile &&
    explicit.codecBearerTokenFile === undefined &&
    explicit.codecEndpoint !== undefined &&
    explicit.codecEndpoint !== selected.codecEndpoint
  )
    throw new Error(
      'Select an explicit codec credential file when overriding an authenticated codec endpoint.',
    );
  const merged = profileSchema.safeParse({
    ...selected,
    ...(replacesTemporalCredential
      ? { bearerTokenFile: undefined, oidcSessionFile: undefined }
      : {}),
    ...fields,
  });
  if (!merged.success)
    throw new Error('Invalid connection or codec configuration.');
  const settings = {
    ...merged.data,
    address: merged.data.address ?? '127.0.0.1:7233',
    namespace: merged.data.namespace ?? 'default',
    context: merged.data.context ?? profile ?? 'local',
    tls: merged.data.tls ?? false,
    cluster: merged.data.cluster ?? false,
    ...(profile === undefined ? {} : { profile }),
  };
  if (settings.bearerTokenFile && settings.oidcSessionFile)
    throw new Error(
      'Specify either a bearer token file or an OIDC session file.',
    );
  const host = settings.address.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (
    (settings.bearerTokenFile || settings.oidcSessionFile) &&
    !settings.tls &&
    !isLiteralLoopback(host)
  )
    throw new Error('A bearer token requires TLS outside literal loopback.');
  if (settings.codecBearerTokenFile) {
    if (!settings.codecEndpoint)
      throw new Error('A codec token file requires a codec endpoint.');
    const url = new URL(settings.codecEndpoint);
    if (
      url.protocol !== 'https:' &&
      !isLiteralLoopback(url.hostname.replace(/^\[|\]$/g, ''))
    )
      throw new Error(
        'A codec bearer token requires HTTPS outside literal loopback.',
      );
  }
  return settings;
}

async function readBearerToken(path: string) {
  const token = (await readLocalFile(path, 64 * 1024)).trim();
  if (!/^[A-Za-z0-9_~+./-]+=*$/.test(token))
    throw new Error('Invalid bearer token.');
  return token;
}

export async function readOperatorToken(
  settings: OperatorConnectionConfiguration,
) {
  if (settings.oidcSessionFile) {
    const { readOperatorOIDCToken } = await import('./operator-auth.js');
    return readOperatorOIDCToken(
      settings.oidcSessionFile,
      settings.address,
      settings.tls,
    );
  }
  if (settings.bearerTokenFile)
    return readBearerToken(settings.bearerTokenFile);
}

export function configuredOperatorCodec(
  settings: OperatorConnectionConfiguration,
  scope: ConnectionContext,
  timeoutMs?: number,
) {
  if (!settings.codecEndpoint) return;
  const tokenFile = settings.codecBearerTokenFile;
  return createHttpCodec({
    endpoint: settings.codecEndpoint,
    provenance: {
      configurationId: settings.profile ?? 'operator-codec',
      context: { ...scope, namespace: settings.namespace },
      mode: 'server-http',
    },
    timeoutMs,
    headers: tokenFile
      ? async () => ({
          authorization: `Bearer ${await readBearerToken(tokenFile)}`,
        })
      : undefined,
  });
}

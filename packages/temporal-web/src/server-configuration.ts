import { environmentalist, secret } from '@lostgradient/environmentalist';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { startConfiguredCodecServer } from './server/configured-codec-server.js';

const integer = z.union([
  z.number().int(),
  z.string().regex(/^\d+$/).transform(Number),
]);
const port = integer.pipe(z.number().min(0).max(65535));
const nonempty = z
  .string()
  .min(1)
  .refine((value) => value.trim() === value);

const persistenceSchema = z.record(z.string(), z.unknown());
const serverConfigurationSchema = z.object({
  port: port.optional(),
  uiPort: port.optional(),
  ui: z.boolean().default(false),
  persistenceConfig: z.string().min(1).optional(),
  persistence: secret(z.string().optional()),
  database: z.string().min(1).optional(),
  codecKeyFile: z.string().min(1).optional(),
  codecModule: z.string().min(1).optional(),
  codecPort: port.optional(),
  uiCodecEndpoint: z.string().min(1).optional(),
  uiOidcConfig: z.string().min(1).optional(),
  jwksFile: z.string().min(1).optional(),
  archiveDirectory: z.string().min(1).optional(),
  clusterName: nonempty.default('active'),
  initialFailoverVersion: integer.pipe(z.number().min(1).max(9)).default(1),
  globalNamespaces: z.boolean().default(false),
  namespaces: z.array(nonempty).min(1).optional(),
  dynamicConfigFile: z.string().min(1).optional(),
  dynamicConfigValues: z
    .array(z.string().regex(/^[^\s=]+=[\s\S]*\S[\s\S]*$/))
    .default([]),
});

type ResolvedServerConfiguration = Omit<
  z.output<typeof serverConfigurationSchema>,
  'namespaces' | 'dynamicConfigValues'
> & { namespaces?: readonly string[]; dynamicConfigValues: readonly string[] };

/** The settings accepted by temporal.config.yaml and the embedded server harness. */
export type TemporalServerConfiguration = Omit<
  z.input<typeof serverConfigurationSchema>,
  'persistence' | 'namespaces' | 'dynamicConfigValues'
> & {
  persistence?: Record<string, unknown>;
  namespaces?: readonly string[];
  dynamicConfigValues?: readonly string[];
};

function parseConfiguration(source: string, location: string) {
  try {
    return parse(source, { merge: true }) as unknown;
  } catch {
    throw new Error(`Invalid YAML in ${location}`);
  }
}

function configurationValues(input: unknown, location: string) {
  const result = persistenceSchema.safeParse(input ?? {});
  if (!result.success) throw new Error(`Expected a mapping in ${location}`);
  const { persistence, ...settings } = result.data;
  if (
    persistence !== undefined &&
    !persistenceSchema.safeParse(persistence).success
  )
    throw new Error(`Expected persistence to be a mapping in ${location}`);
  return {
    ...settings,
    // Environmentalist folds configuration keys. Temporal owns the spelling of this section.
    ...(persistence === undefined
      ? {}
      : { persistence: stringify({ persistence }) }),
  };
}

/** Load a caller-supplied file or object without consulting ambient project configuration. */
export async function loadServerConfiguration(
  input: TemporalServerConfiguration | string | URL | undefined,
) {
  const location =
    typeof input === 'string' || input instanceof URL ? input : undefined;
  const source =
    location === undefined
      ? input
      : parseConfiguration(await readFile(location, 'utf8'), String(location));
  return environmentalist({
    name: 'temporal',
    argv: [],
    schema: serverConfigurationSchema,
    sources: [
      {
        id: 'project-config',
        kind: 'typed',
        load: () => ({
          values: configurationValues(
            source,
            String(location ?? 'configuration'),
          ),
          location: String(location ?? 'configuration'),
        }),
      },
      'defaults',
    ],
  });
}

/** Resolve embedded server settings from explicit flags, environment, and project configuration. */
export function resolveServerConfiguration(
  flags: Record<string, unknown>,
  env?: Record<string, string>,
  cwd = process.cwd(),
) {
  return environmentalist({
    name: 'temporal',
    envPrefix: 'TOOLKIT_TEMPORAL',
    argv: [],
    env,
    cwd,
    sources: [
      {
        id: 'flags',
        kind: 'typed',
        load: () => ({ values: flags, location: 'argv' }),
      },
      'search-params',
      'env',
      'dotenv',
      {
        id: 'project-config',
        kind: 'typed',
        async load({ cwd }) {
          const location = join(cwd, 'temporal.config.yaml');
          const source = await readFile(location, 'utf8').catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (source === undefined) return;

          return {
            location,
            values: configurationValues(
              parseConfiguration(source, location),
              location,
            ),
          };
        },
      },
      'package-json',
      'user-dotfile',
      'xdg-config',
      'home-config',
      'defaults',
    ],
    schema: serverConfigurationSchema,
  });
}

const codecEndpoint = z.url().refine((raw) => {
  const url = new URL(raw);
  return (
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ((isIP(url.hostname) === 4 && url.hostname.startsWith('127.')) ||
          url.hostname === '[::1]')))
  );
});

/** Materialize inline persistence and start the optional accompanying Codec Server. */
export async function prepareTemporalServer(
  settings: ResolvedServerConfiguration,
  defaults: { namespaces: readonly string[]; port: number; database?: string },
) {
  if (settings.database && settings.persistenceConfig)
    throw new Error('Configure either database or persistenceConfig.');
  const inlinePersistence =
    settings.database || settings.persistenceConfig
      ? undefined
      : settings.persistence;
  const port = settings.port ?? defaults.port;
  const uiPort =
    settings.uiPort ?? (settings.ui ? port + (port > 64535 ? -1000 : 1000) : 0);
  if (settings.uiOidcConfig && !uiPort)
    throw new Error('--ui-oidc-config requires --ui-port.');
  if (
    settings.uiCodecEndpoint &&
    (!uiPort || !codecEndpoint.safeParse(settings.uiCodecEndpoint).success)
  )
    throw new Error(
      '--ui-codec-endpoint requires --ui-port and a trusted HTTPS or literal loopback endpoint.',
    );
  if (
    settings.uiCodecEndpoint &&
    (settings.codecKeyFile || settings.codecModule)
  )
    throw new Error('Choose an external or accompanying Codec Server.');
  if (
    settings.codecPort !== undefined &&
    !settings.codecKeyFile &&
    !settings.codecModule
  )
    throw new Error(
      '--codec-port requires --codec-key-file or --codec-module.',
    );
  if (settings.dynamicConfigFile && settings.dynamicConfigValues.length)
    throw new Error(
      'Use either --dynamic-config-file or --dynamic-config-value.',
    );

  let temporaryDirectory: string | undefined;
  let codec: Awaited<ReturnType<typeof startConfiguredCodecServer>> | undefined;
  const close = async () => {
    try {
      await codec?.close();
    } finally {
      if (temporaryDirectory)
        await rm(temporaryDirectory, { recursive: true, force: true });
    }
  };
  try {
    let persistenceConfigFile = settings.persistenceConfig;
    if (inlinePersistence !== undefined) {
      temporaryDirectory = await mkdtemp(
        join(tmpdir(), 'temporal-persistence-'),
      );
      persistenceConfigFile = join(temporaryDirectory, 'persistence.yaml');
      await writeFile(persistenceConfigFile, inlinePersistence, {
        mode: 0o600,
      });
    }
    if (settings.codecKeyFile || settings.codecModule) {
      codec = await startConfiguredCodecServer({
        keyFile: settings.codecKeyFile,
        modulePath: settings.codecModule,
        port: settings.codecPort ?? 0,
        allowedOrigins: uiPort ? [`http://127.0.0.1:${uiPort}`] : [],
      });
    }
    return {
      configuration: {
        port,
        uiPort,
        namespaces: settings.namespaces ?? defaults.namespaces,
        database:
          settings.database ??
          (persistenceConfigFile ? undefined : defaults.database),
        persistenceConfigFile,
        jwksFile: settings.jwksFile,
        archiveDirectory: settings.archiveDirectory,
        clusterName: settings.clusterName,
        initialFailoverVersion: settings.initialFailoverVersion,
        globalNamespaces: settings.globalNamespaces,
        dynamicConfigFile: settings.dynamicConfigFile,
        dynamicConfigValues: settings.dynamicConfigValues,
        uiOIDCConfig: settings.uiOidcConfig,
        uiCodecEndpoint:
          uiPort && codec ? codec.address : settings.uiCodecEndpoint,
      },
      codecUrl: codec?.address,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
